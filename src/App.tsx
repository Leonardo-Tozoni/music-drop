import type { Session } from '@supabase/supabase-js'
import { useCallback, useEffect, useState } from 'react'
import { Link, Navigate, Route, Routes, useMatch, useNavigate } from 'react-router-dom'
import './App.css'
import logo from './assets/logo.png'
import AddTracksModal from './components/AddTracksModal'
import AgendaView from './components/AgendaView'
import ChordSheet from './components/ChordSheet'
import EventDetail from './components/EventDetail'
import { CloseIcon, MenuIcon } from './components/Icons'
import ImportYoutubeModal from './components/ImportYoutubeModal'
import BulkImportModal from './components/BulkImportModal'
import Login from './components/Login'
import ProfileModal from './components/ProfileModal'
import Player from './components/Player'
import PlaylistView from './components/PlaylistView'
import Sidebar from './components/Sidebar'
import StageView from './components/StageView'
import TrackList from './components/TrackList'
import UploadModal from './components/UploadModal'
import { neighborIndex, REPEAT_CYCLE, shuffleWithFirst, type RepeatMode } from './lib/queue'
import { supabase } from './lib/supabase'
import type { Playlist, PlaylistTrackWithTrack, Track } from './types'

const MAX_SHIFT = 6
const PITCH_STORAGE_KEY = 'music-drop:pitch'
const PLAYBACK_STORAGE_KEY = 'music-drop:playback'

function loadPlaybackPrefs(): { repeat: RepeatMode; shuffle: boolean } {
  try {
    const stored = JSON.parse(localStorage.getItem(PLAYBACK_STORAGE_KEY) ?? '{}')
    return {
      repeat: Object.hasOwn(REPEAT_CYCLE, stored.repeat) ? stored.repeat : 'off',
      shuffle: stored.shuffle === true,
    }
  } catch {
    return { repeat: 'off', shuffle: false }
  }
}

function loadPitchMap(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(PITCH_STORAGE_KEY) ?? '{}')
  } catch {
    return {}
  }
}

function App() {
  // undefined = still checking the stored session
  const [session, setSession] = useState<Session | null | undefined>(undefined)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, s) => setSession(s))
    return () => subscription.unsubscribe()
  }, [])

  if (session === undefined) return <div className="empty-state">Carregando...</div>
  if (!session) return <Login />
  return <BandApp userId={session.user.id} />
}

function BandApp({ userId }: { userId: string }) {
  const navigate = useNavigate()
  const playlistMatch = useMatch('/repertorios/:id')
  const selectedPlaylistId = playlistMatch?.params.id ?? null

  const [tracks, setTracks] = useState<Track[]>([])
  const [playlists, setPlaylists] = useState<Playlist[]>([])
  const [viewedPlaylistTracks, setViewedPlaylistTracks] = useState<PlaylistTrackWithTrack[]>([])
  const [queue, setQueue] = useState<Track[]>([])
  const [currentTrackId, setCurrentTrackId] = useState<string | null>(null)
  // Shuffled copy of the queue, kept even while shuffle is off so turning it on is instant
  const [shuffledQueue, setShuffledQueue] = useState<Track[]>([])
  const [playbackPrefs, setPlaybackPrefs] = useState(loadPlaybackPrefs)
  const { repeat, shuffle } = playbackPrefs
  const [pitchByTrack, setPitchByTrack] = useState<Record<string, number>>(loadPitchMap)
  const [profileName, setProfileName] = useState('')
  const [showUpload, setShowUpload] = useState(false)
  const [showYoutube, setShowYoutube] = useState(false)
  const [showAddTracks, setShowAddTracks] = useState(false)
  const [showProfile, setShowProfile] = useState(false)
  const [showBulk, setShowBulk] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [loading, setLoading] = useState(true)

  // The mobile menu covers the whole screen: freeze the page behind it and let Esc close it
  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false) }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [menuOpen])

  // Header actions are hidden on mobile; the menu repeats them and closes before opening a modal
  const fromMenu = (action: () => void) => () => { setMenuOpen(false); action() }

  const fetchTracks = useCallback(async () => {
    const { data } = await supabase
      .from('tracks')
      .select('*')
      .order('created_at', { ascending: false })
    if (data) setTracks(data)
    setLoading(false)
  }, [])

  const fetchPlaylists = useCallback(async () => {
    const { data } = await supabase
      .from('playlists')
      .select('*')
      .order('created_at')
    if (data) setPlaylists(data)
  }, [])

  const fetchPlaylistTracks = useCallback(async (playlistId: string) => {
    const { data } = await supabase
      .from('playlist_tracks')
      .select('*, track:tracks(*)')
      .eq('playlist_id', playlistId)
      .order('position')
    const rows = (data ?? []) as unknown as PlaylistTrackWithTrack[]
    return rows
  }, [])

  const refreshViewedPlaylist = useCallback(async () => {
    if (selectedPlaylistId) setViewedPlaylistTracks(await fetchPlaylistTracks(selectedPlaylistId))
  }, [selectedPlaylistId, fetchPlaylistTracks])

  useEffect(() => {
    fetchTracks()
    fetchPlaylists()
    supabase.from('profiles').select('name').eq('id', userId).maybeSingle()
      .then(({ data }) => setProfileName(data?.name ?? ''))
  }, [fetchTracks, fetchPlaylists, userId])

  // YouTube imports finish on the server; refresh the list when their status changes
  useEffect(() => {
    const channel = supabase
      .channel('tracks')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tracks' }, fetchTracks)
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [fetchTracks])

  useEffect(() => {
    if (selectedPlaylistId) refreshViewedPlaylist()
    else setViewedPlaylistTracks([])
  }, [selectedPlaylistId, refreshViewedPlaylist])

  const playOrder = shuffle ? shuffledQueue : queue
  const currentTrack = queue.find((t) => t.id === currentTrackId) ?? null
  const currentIndex = currentTrack ? playOrder.findIndex((t) => t.id === currentTrackId) : -1
  const nextIndex = neighborIndex(currentIndex, playOrder.length, 1, repeat === 'all')
  const prevIndex = neighborIndex(currentIndex, playOrder.length, -1, repeat === 'all')
  const audioUrl = currentTrack?.file_path
    ? supabase.storage.from('music').getPublicUrl(currentTrack.file_path).data.publicUrl
    : ''

  const semitonesFor = useCallback((trackId: string) => pitchByTrack[trackId] ?? 0, [pitchByTrack])

  const handleSemitonesChange = useCallback((trackId: string, semitones: number) => {
    const clamped = Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, semitones))
    setPitchByTrack((prev) => {
      const next = { ...prev, [trackId]: clamped }
      if (clamped === 0) delete next[trackId]
      try { localStorage.setItem(PITCH_STORAGE_KEY, JSON.stringify(next)) } catch { /* storage unavailable */ }
      return next
    })
  }, [])

  const handleNext = useCallback(() => {
    if (nextIndex >= 0) setCurrentTrackId(playOrder[nextIndex].id)
  }, [nextIndex, playOrder])

  const handlePrev = useCallback(() => {
    if (prevIndex >= 0) setCurrentTrackId(playOrder[prevIndex].id)
  }, [prevIndex, playOrder])

  const savePlaybackPrefs = (prefs: { repeat: RepeatMode; shuffle: boolean }) => {
    setPlaybackPrefs(prefs)
    try { localStorage.setItem(PLAYBACK_STORAGE_KEY, JSON.stringify(prefs)) } catch { /* storage unavailable */ }
  }

  const cycleRepeat = () => savePlaybackPrefs({ repeat: REPEAT_CYCLE[repeat], shuffle })

  const toggleShuffle = () => {
    // Fresh order on every activation, starting from the song that is playing
    if (!shuffle) setShuffledQueue(shuffleWithFirst(queue, currentTrackId))
    savePlaybackPrefs({ repeat, shuffle: !shuffle })
  }

  const startQueue = (list: Track[], trackId: string) => {
    setQueue(list)
    setShuffledQueue(shuffleWithFirst(list, trackId))
    setCurrentTrackId(trackId)
  }

  const playable = (list: Track[]) => list.filter((t) => t.status === 'ready' && t.file_path)

  const playFromAllTracks = (trackId: string) => {
    startQueue(playable(tracks), trackId)
  }

  const playFromPlaylist = (trackId: string) => {
    startQueue(playable(viewedPlaylistTracks.map((pt) => pt.track)), trackId)
  }

  const handlePlaySetlist = async (playlistId: string) => {
    const list = playable((await fetchPlaylistTracks(playlistId)).map((pt) => pt.track))
    if (list.length === 0) return
    // With shuffle on the setlist starts from a random song instead of always the first
    const first = shuffle ? list[Math.floor(Math.random() * list.length)] : list[0]
    startQueue(list, first.id)
  }

  const handleDeleteTrack = async (track: Track) => {
    if (track.file_path) await supabase.storage.from('music').remove([track.file_path])
    await supabase.from('tracks').delete().eq('id', track.id)
    if (currentTrackId === track.id) { setCurrentTrackId(null); setQueue([]); setShuffledQueue([]) }
    fetchTracks()
    refreshViewedPlaylist()
  }

  const handleCreatePlaylist = async (name: string) => {
    const { data } = await supabase.from('playlists').insert({ name }).select().single()
    if (data) {
      await fetchPlaylists()
      setMenuOpen(false)
      navigate(`/repertorios/${data.id}`)
    }
  }

  const handleDeletePlaylist = async (playlistId: string) => {
    await supabase.from('playlists').delete().eq('id', playlistId)
    fetchPlaylists()
    if (selectedPlaylistId === playlistId) navigate('/musicas')
  }

  const handleAddTracksToPlaylist = async (trackIds: string[]) => {
    const maxPos =
      viewedPlaylistTracks.length > 0
        ? Math.max(...viewedPlaylistTracks.map((pt) => pt.position))
        : -1
    const rows = trackIds.map((id, i) => ({
      playlist_id: selectedPlaylistId,
      track_id: id,
      position: maxPos + 1 + i,
    }))
    await supabase.from('playlist_tracks').insert(rows)
    refreshViewedPlaylist()
    setShowAddTracks(false)
  }

  const handleRemoveFromPlaylist = async (playlistTrackId: string) => {
    await supabase.from('playlist_tracks').delete().eq('id', playlistTrackId)
    refreshViewedPlaylist()
  }

  const handleReorder = async (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1
    if (targetIndex < 0 || targetIndex >= viewedPlaylistTracks.length) return
    const a = viewedPlaylistTracks[index]
    const b = viewedPlaylistTracks[targetIndex]
    await Promise.all([
      supabase.from('playlist_tracks').update({ position: b.position }).eq('id', a.id),
      supabase.from('playlist_tracks').update({ position: a.position }).eq('id', b.id),
    ])
    refreshViewedPlaylist()
  }

  const selectedPlaylist = playlists.find((p) => p.id === selectedPlaylistId)

  return (
    <div className="app">
      <header className="header">
        <button className="menu-btn" onClick={() => setMenuOpen(true)} title="Menu" aria-label="Abrir menu">
          <MenuIcon size={24} />
        </button>
        <Link to="/agenda" className="logo"><img src={logo} alt="Página 404" /><span>Ecossistema</span></Link>
        <div className="header-actions">
          <button className="btn-youtube" onClick={() => setShowYoutube(true)}>+ YouTube</button>
          <button className="btn-primary" onClick={() => setShowUpload(true)}>+ Upload</button>
          <button className="header-user" onClick={() => setShowProfile(true)} title="Meu perfil">{profileName || 'Perfil'}</button>
          <button className="header-logout" onClick={() => supabase.auth.signOut()} title="Sair">Sair</button>
        </div>
      </header>

      <div
        className={`mobile-menu${menuOpen ? ' open' : ''}`}
        inert={!menuOpen}
        // Any link inside (nav item, playlist) navigates away, so close the menu with it
        onClick={(e) => { if ((e.target as HTMLElement).closest('a')) setMenuOpen(false) }}
      >
        <div className="mobile-menu-top">
          <img src={logo} alt="Página 404" className="mobile-menu-logo" />
          <button className="menu-btn" onClick={() => setMenuOpen(false)} title="Fechar" aria-label="Fechar menu">
            <CloseIcon size={26} />
          </button>
        </div>
        <button className="mobile-menu-profile" onClick={fromMenu(() => setShowProfile(true))}>
          <span className="mobile-menu-avatar">{(profileName || '?').charAt(0).toUpperCase()}</span>
          <span>
            <strong>{profileName || 'Meu perfil'}</strong>
            <small>Editar perfil</small>
          </span>
        </button>
        <Sidebar
          playlists={playlists}
          trackCount={tracks.length}
          onCreatePlaylist={handleCreatePlaylist}
          onDeletePlaylist={handleDeletePlaylist}
        />
        <div className="mobile-menu-actions">
          <button className="btn-youtube" onClick={fromMenu(() => setShowYoutube(true))}>+ YouTube</button>
          <button className="btn-primary" onClick={fromMenu(() => setShowUpload(true))}>+ Upload</button>
          <button className="btn-secondary" onClick={() => supabase.auth.signOut()}>Sair</button>
        </div>
      </div>

      <div className="content-area">
        <Sidebar
          playlists={playlists}
          trackCount={tracks.length}
          onCreatePlaylist={handleCreatePlaylist}
          onDeletePlaylist={handleDeletePlaylist}
        />

        <main className="main" style={{ paddingBottom: currentTrack ? '110px' : '24px' }}>
          <Routes>
            <Route path="/" element={<Navigate to="/agenda" replace />} />
            <Route
              path="/musicas"
              element={
                loading ? (
                  <div className="empty-state">Carregando...</div>
                ) : tracks.length === 0 ? (
                  <div className="empty-state">
                    <p>Nenhuma música ainda.</p>
                    <div className="header-actions">
                      <button className="btn-secondary" onClick={() => setShowYoutube(true)}>Importar do YouTube</button>
                      <button className="btn-primary" onClick={() => setShowUpload(true)}>Fazer upload</button>
                    </div>
                  </div>
                ) : (
                  <TrackList
                    tracks={tracks}
                    currentTrackId={currentTrackId}
                    onSelect={playFromAllTracks}
                    onDelete={handleDeleteTrack}
                  />
                )
              }
            />
            <Route
              path="/musicas/:id/cifra"
              element={
                loading ? <div className="empty-state">Carregando...</div> : (
                  <ChordSheet
                    tracks={tracks}
                    semitonesFor={semitonesFor}
                    onSemitonesChange={handleSemitonesChange}
                    onSaved={fetchTracks}
                  />
                )
              }
            />
            <Route
              path="/repertorios/:id"
              element={
                selectedPlaylist ? (
                  <PlaylistView
                    playlist={selectedPlaylist}
                    tracks={viewedPlaylistTracks}
                    currentTrackId={currentTrackId}
                    onPlay={playFromPlaylist}
                    onReorder={handleReorder}
                    onRemove={handleRemoveFromPlaylist}
                    onAddTracks={() => setShowAddTracks(true)}
                    onDeletePlaylist={() => handleDeletePlaylist(selectedPlaylist.id)}
                  />
                ) : (
                  <div className="empty-state">Carregando...</div>
                )
              }
            />
            {(['letras', 'cifras'] as const).map((mode) => (
              <Route
                key={mode}
                path={`/${mode}/:playlistId?`}
                element={<StageView mode={mode} playlists={playlists} fetchPlaylistTracks={fetchPlaylistTracks} semitonesFor={semitonesFor} />}
              />
            ))}
            <Route path="/agenda" element={<AgendaView userId={userId} playlists={playlists} />} />
            <Route
              path="/agenda/:id"
              element={<EventDetail userId={userId} playlists={playlists} onPlaySetlist={handlePlaySetlist} />}
            />
            <Route path="*" element={<Navigate to="/agenda" replace />} />
          </Routes>
        </main>
      </div>

      {currentTrack && (
        <Player
          track={currentTrack}
          audioUrl={audioUrl}
          semitones={semitonesFor(currentTrack.id)}
          onSemitonesChange={(s) => handleSemitonesChange(currentTrack.id, s)}
          onPrev={handlePrev}
          onNext={handleNext}
          hasPrev={prevIndex >= 0}
          hasNext={nextIndex >= 0}
          // Repeating a one-song queue is the same as repeating that song
          loop={repeat === 'one' || (repeat === 'all' && playOrder.length === 1)}
          repeat={repeat}
          shuffle={shuffle}
          onCycleRepeat={cycleRepeat}
          onToggleShuffle={toggleShuffle}
        />
      )}

      {showUpload && (
        <UploadModal
          onClose={() => setShowUpload(false)}
          onSuccess={() => { fetchTracks(); setShowUpload(false); navigate('/musicas') }}
        />
      )}

      {showYoutube && (
        <ImportYoutubeModal
          onClose={() => setShowYoutube(false)}
          onSuccess={() => { fetchTracks(); setShowYoutube(false); navigate('/musicas') }}
          onBulk={() => { setShowYoutube(false); setShowBulk(true) }}
        />
      )}

      {showBulk && (
        <BulkImportModal
          tracks={tracks}
          onClose={() => setShowBulk(false)}
          onSuccess={(playlistId) => {
            fetchTracks()
            fetchPlaylists()
            setShowBulk(false)
            navigate(playlistId ? `/repertorios/${playlistId}` : '/musicas')
          }}
        />
      )}

      {showProfile && (
        <ProfileModal
          userId={userId}
          name={profileName}
          onClose={() => setShowProfile(false)}
          onSaved={(name) => { setProfileName(name); setShowProfile(false) }}
        />
      )}

      {showAddTracks && selectedPlaylistId && (
        <AddTracksModal
          allTracks={tracks}
          existingTrackIds={new Set(viewedPlaylistTracks.map((pt) => pt.track_id))}
          onAdd={handleAddTracksToPlaylist}
          onClose={() => setShowAddTracks(false)}
        />
      )}
    </div>
  )
}

export default App
