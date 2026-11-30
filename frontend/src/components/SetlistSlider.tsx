import React, { useState, useEffect, useRef, useMemo } from 'react';
import axios from 'axios';
import { Song, Concert } from '../types';
import { MapPin, History, Clock, Save, Send, ChevronDown, Check } from 'lucide-react';
import { API_BASE_URL } from '../constants';
import { getStoredAdminKey } from '../context/AuthContext';
import ConcertTimelineModal from './ConcertTimelineModal';

const ARTIST_BADGE_STYLES: Record<string, string> = {
  aespa: 'bg-purple-500/20 text-purple-300 border-purple-400/40',
  TWICE: 'bg-twice-magenta/20 text-twice-apricot border-twice-magenta/40',
  IVE: 'bg-sky-500/20 text-sky-300 border-sky-400/40',
  'LE SSERAFIM': 'bg-indigo-500/20 text-indigo-300 border-indigo-400/40',
  BLACKPINK: 'bg-pink-500/20 text-pink-300 border-pink-400/40',
  NewJeans: 'bg-blue-500/20 text-blue-300 border-blue-400/40',
};

function getArtistBadgeClass(artist?: string): string {
  return ARTIST_BADGE_STYLES[artist || 'TWICE'] || 'bg-slate-700/60 text-gray-200 border-slate-500/40';
}

function getArtistInitials(artist?: string): string {
  const a = (artist || 'TWICE').trim();
  if (a.toLowerCase() === 'aespa') return 'æ';
  return a.slice(0, 2).toUpperCase();
}

interface SetlistSliderProps {
  songs: Song[];
  concerts: Concert[];
  selectedConcert: string;
  onConcertChange: (val: string) => void;
  startOrder: number;
  endOrder: number;
  onChange: (start: number, end: number) => void;
}

const SetlistSlider: React.FC<SetlistSliderProps> = ({ 
  songs, 
  concerts, 
  selectedConcert, 
  onConcertChange, 
  startOrder, 
  endOrder, 
  onChange 
}) => {
  const [showTimeline, setShowTimeline] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [artistFilter, setArtistFilter] = useState<string>('ALL');
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const adminKey = getStoredAdminKey();

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const availableArtists = useMemo(() => {
    const set = new Set<string>();
    concerts.forEach(c => {
      if (c.city !== 'Other') set.add(c.artist || 'TWICE');
    });
    return ['ALL', ...Array.from(set)];
  }, [concerts]);

  const activeConcert = concerts.find(c => c.id.toString() === selectedConcert);
  const hasCustomSetlist = activeConcert && activeConcert.setlist && activeConcert.setlist.length > 0;

  // Setlist Editor State
  const [selectedItemId, setSelectedItemId] = useState<number | null>(null);
  const [editTime, setEditTime] = useState<number | string>(0);
  const [isUpdating, setIsUpdating] = useState(false);

  // Sync editor state when concert or item changes
  useEffect(() => {
    if (activeConcert?.setlist && activeConcert.setlist.length > 0) {
      const firstItem = activeConcert.setlist[0];
      setSelectedItemId(firstItem.id);
      setEditTime(firstItem.start_time || 0);
    } else {
      setSelectedItemId(null);
      setEditTime(0);
    }
  }, [selectedConcert, activeConcert]);

  const handleItemSelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const id = parseInt(e.target.value);
    setSelectedItemId(id);
    const item = activeConcert?.setlist?.find(i => i.id === id);
    if (item) setEditTime(item.start_time || 0);
  };

  const handleUpdate = async () => {
    if (!selectedItemId) return;
    const seconds = typeof editTime === 'string' ? parseFloat(editTime) : editTime;
    
    setIsUpdating(true);
    try {
      if (adminKey) {
        // Direct Update for Admin
        await axios.patch(`${API_BASE_URL}/admin/setlist/${selectedItemId}?start_time=${seconds}`, {}, {
          headers: { Authorization: `Bearer ${adminKey}` }
        });
        alert("Master timeline updated successfully!");
        // We might want to trigger a data refresh here
        window.location.reload(); 
      } else {
        // Suggestion for Users
        await axios.post(`${API_BASE_URL}/contributions`, {
          suggested_setlist_id: selectedItemId,
          suggested_start_time: seconds,
          suggested_concert_id: activeConcert?.id
        });
        alert("Thank you! Your sync suggestion has been submitted for review.");
      }
    } catch (err: any) {
      alert(err.response?.data?.detail || "Update failed");
    } finally {
      setIsUpdating(false);
    }
  };

  const displaySource = hasCustomSetlist 
    ? activeConcert.setlist!.map(sl => ({
        id: sl.song_id || (1000000 + sl.id), 
        name: sl.event_name || sl.song?.name || "Unknown Track",
        order: sl.display_order + 1, 
        is_solo: sl.song?.is_solo || false
      }))
    : songs.filter((s): s is Song & { order: number } => typeof s.order === 'number');

  const validSongs = displaySource;
  const minOrder = validSongs.length > 0 ? Math.min(...validSongs.map(s => s.order)) : 1;
  const actualMaxOrder = validSongs.length > 0 ? Math.max(...validSongs.map(s => s.order)) : (songs.length || 37);
  const maxOrder = actualMaxOrder + 1;

  const clampedStart = Math.max(minOrder, Math.min(startOrder, maxOrder));
  const clampedEnd = Math.max(minOrder, Math.min(endOrder, maxOrder));

  const displaySongs: (Song & { order: number })[] = [
    ...validSongs,
    { id: -1, name: "No song tag", order: maxOrder, is_solo: false } as Song & { order: number }
  ];
  
  if (songs.length === 0) return (
    <div className="w-full bg-slate-900/60 border-y border-slate-800/50 backdrop-blur-md p-8 text-center text-gray-600 italic">
      Initializing timeline...
    </div>
  );

  const handleStartChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseInt(e.target.value, 10);
    if (isNaN(val)) return;
    onChange(Math.min(val, clampedEnd), clampedEnd);
  };

  const handleEndChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseInt(e.target.value, 10);
    if (isNaN(val)) return;
    onChange(clampedStart, Math.max(val, clampedStart));
  };

  const getSongName = (order: number) => {
    const safeOrder = Math.max(minOrder, Math.min(order, maxOrder));
    if (safeOrder === maxOrder) return "No song tag";
    return displaySongs.find(s => s.order === safeOrder)?.name || `Track ${safeOrder}`;
  };

  const calculatePercent = (order: number) => {
    if (maxOrder === minOrder) return 0;
    const safeOrder = Math.max(minOrder, Math.min(order, maxOrder));
    return ((safeOrder - minOrder) / (maxOrder - minOrder)) * 100;
  };

  const now = new Date();
  now.setHours(0, 0, 0, 0);

  const matchesArtist = (c: Concert) => artistFilter === 'ALL' || (c.artist || 'TWICE') === artistFilter;

  const pastConcerts = concerts
    .filter(c => c.city !== 'Other' && c.date && new Date(c.date) <= now && matchesArtist(c))
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    
  const futureConcerts = concerts
    .filter(c => c.city !== 'Other' && c.date && new Date(c.date) > now && matchesArtist(c))
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  const otherConcert = concerts.find(c => c.city === 'Other');
  const totalVideoCount = concerts.reduce((acc, c) => acc + (c.video_count || 0), 0);

  return (
    <div className="w-full bg-slate-900/60 border-y border-slate-800/50 backdrop-blur-md p-8 relative overflow-visible group">
      <div className="max-w-5xl mx-auto space-y-10">
        <div className="flex flex-wrap justify-between items-end border-b border-white/5 pb-4 gap-4">
          <div className="flex flex-wrap gap-8 items-end">
            <div className="space-y-1 min-w-[280px] sm:min-w-[340px]" ref={dropdownRef}>
              <span className="text-[10px] font-black uppercase tracking-[0.3em] text-twice-apricot drop-shadow-[0_0_5px_rgba(255,179,92,0.4)] flex items-center gap-2">
                <MapPin className="h-3 w-3" /> Artist & Event
              </span>
              <div className="flex items-center gap-2 relative">
                <button
                  type="button"
                  onClick={() => setDropdownOpen(prev => !prev)}
                  className="flex-1 bg-slate-800/90 hover:bg-slate-800 border border-slate-700/70 hover:border-twice-magenta/50 rounded-xl px-3 py-2 text-xs transition-all flex items-center justify-between gap-2 text-left cursor-pointer"
                >
                  {activeConcert ? (
                    <div className="flex items-center gap-2.5 min-w-0">
                      {activeConcert.thumbnail_url ? (
                        <img
                          src={activeConcert.thumbnail_url}
                          alt={activeConcert.artist || 'Artist'}
                          className="w-7 h-7 rounded-lg object-cover border border-white/15 flex-shrink-0"
                        />
                      ) : (
                        <span className={`w-7 h-7 rounded-lg border flex items-center justify-center text-[10px] font-black flex-shrink-0 ${getArtistBadgeClass(activeConcert.artist)}`}>
                          {getArtistInitials(activeConcert.artist)}
                        </span>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase border ${getArtistBadgeClass(activeConcert.artist)}`}>
                            {activeConcert.artist || 'TWICE'}
                          </span>
                          <span className="text-white font-black uppercase tracking-tight truncate">
                            {activeConcert.city} ({activeConcert.video_count || 0})
                          </span>
                        </div>
                        <div className="text-[10px] text-gray-400 truncate">
                          {new Date(activeConcert.date).toLocaleDateString()} · {activeConcert.venue}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2.5">
                      <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-twice-magenta/30 to-purple-500/30 border border-white/15 flex items-center justify-center text-[10px] font-black text-white">
                        ALL
                      </span>
                      <span className="text-white font-black italic uppercase tracking-tight">
                        ALL EVENTS ({totalVideoCount})
                      </span>
                    </div>
                  )}
                  <ChevronDown className={`h-4 w-4 text-gray-400 flex-shrink-0 transition-transform ${dropdownOpen ? 'rotate-180 text-twice-magenta' : ''}`} />
                </button>

                {dropdownOpen && (
                  <div className="absolute left-0 top-full mt-2 w-[340px] sm:w-[420px] max-h-[420px] flex flex-col bg-slate-950/95 backdrop-blur-xl border border-slate-700/80 rounded-2xl shadow-2xl z-50 overflow-hidden">
                    {availableArtists.length > 2 && (
                      <div className="flex items-center gap-1.5 p-2.5 border-b border-slate-800 bg-slate-900/80 overflow-x-auto">
                        {availableArtists.map(art => (
                          <button
                            key={art}
                            type="button"
                            onClick={() => setArtistFilter(art)}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all border flex-shrink-0 cursor-pointer ${
                              artistFilter === art
                                ? 'bg-twice-magenta text-white border-twice-magenta shadow-sm'
                                : 'bg-slate-800/80 text-gray-400 border-slate-700 hover:text-white'
                            }`}
                          >
                            {art}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="overflow-y-auto divide-y divide-slate-800/60">
                      <button
                        type="button"
                        onClick={() => {
                          onConcertChange('');
                          setDropdownOpen(false);
                        }}
                        className={`w-full px-3 py-2.5 flex items-center justify-between text-left hover:bg-slate-800/70 transition-colors cursor-pointer ${
                          !selectedConcert ? 'bg-twice-magenta/10' : ''
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-twice-magenta/30 to-purple-500/30 border border-white/15 flex items-center justify-center text-[10px] font-black text-white">
                            ALL
                          </span>
                          <div>
                            <div className="text-xs font-black text-white uppercase">ALL EVENTS</div>
                            <div className="text-[10px] text-gray-400">{totalVideoCount} videos across all artists</div>
                          </div>
                        </div>
                        {!selectedConcert && <Check className="h-4 w-4 text-twice-magenta" />}
                      </button>

                      {pastConcerts.map(c => {
                        const hasTimeline = c.setlist && c.setlist.length > 0;
                        const isSelected = c.id.toString() === selectedConcert;
                        const artistName = c.artist || 'TWICE';
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              onConcertChange(c.id.toString());
                              setDropdownOpen(false);
                            }}
                            className={`w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-800/70 transition-colors cursor-pointer ${
                              isSelected ? 'bg-twice-magenta/15' : ''
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {c.thumbnail_url ? (
                                <img
                                  src={c.thumbnail_url}
                                  alt={artistName}
                                  className="w-9 h-9 rounded-lg object-cover border border-white/15 flex-shrink-0 bg-slate-900"
                                />
                              ) : (
                                <span className={`w-9 h-9 rounded-lg border flex items-center justify-center text-xs font-black flex-shrink-0 ${getArtistBadgeClass(artistName)}`}>
                                  {getArtistInitials(artistName)}
                                </span>
                              )}
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase border ${getArtistBadgeClass(artistName)}`}>
                                    {artistName}
                                  </span>
                                  <span className="text-xs font-black text-white uppercase tracking-tight">
                                    {c.city}
                                  </span>
                                  <span className="text-[10px] font-bold text-gray-400">
                                    ({c.video_count || 0})
                                  </span>
                                  {hasTimeline && (
                                    <span className="px-1.5 py-0.5 rounded bg-twice-magenta/20 text-twice-magenta border border-twice-magenta/30 text-[8px] font-black uppercase tracking-wider">
                                      TIMELINE
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-gray-400 truncate mt-0.5">
                                  {new Date(c.date).toLocaleDateString()} · {c.venue}
                                </div>
                              </div>
                            </div>
                            {isSelected && <Check className="h-4 w-4 text-twice-magenta flex-shrink-0" />}
                          </button>
                        );
                      })}

                      {otherConcert && artistFilter === 'ALL' && (
                        <button
                          type="button"
                          onClick={() => {
                            onConcertChange(otherConcert.id.toString());
                            setDropdownOpen(false);
                          }}
                          className="w-full px-3 py-2.5 flex items-center justify-between text-left hover:bg-slate-800/70 transition-colors cursor-pointer"
                        >
                          <span className="text-xs font-black text-twice-apricot uppercase">
                            OTHER CONTENT / VLOGS ({otherConcert.video_count || 0})
                          </span>
                        </button>
                      )}

                      {futureConcerts.length > 0 && (
                        <>
                          <div className="px-3 py-1.5 text-[9px] font-black text-gray-500 uppercase tracking-widest bg-slate-900/90 text-center">
                            Upcoming
                          </div>
                          {futureConcerts.map(c => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                onConcertChange(c.id.toString());
                                setDropdownOpen(false);
                              }}
                              className="w-full px-3 py-2 flex items-center gap-2.5 text-left opacity-60 hover:opacity-100 hover:bg-slate-800/70 transition-all cursor-pointer"
                            >
                              <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase border ${getArtistBadgeClass(c.artist)}`}>
                                {c.artist || 'TWICE'}
                              </span>
                              <span className="text-xs font-bold text-gray-300 uppercase">
                                {c.city} ({c.video_count || 0}) - {new Date(c.date).toLocaleDateString()}
                              </span>
                            </button>
                          ))}
                        </>
                      )}
                    </div>
                  </div>
                )}

                {activeConcert && activeConcert.setlist && activeConcert.setlist.length > 0 && (
                  <button 
                    onClick={() => setShowTimeline(true)}
                    className="bg-slate-800 hover:bg-twice-magenta/20 p-3 rounded-xl border border-slate-700 hover:border-twice-magenta/50 text-twice-magenta transition-all group/info relative"
                  >
                    <History className="h-5 w-5" />
                    <div className="absolute -top-10 left-1/2 -translate-x-1/2 bg-twice-magenta text-white text-[8px] font-black px-2 py-1 rounded opacity-0 group-hover/info:opacity-100 transition-opacity whitespace-nowrap uppercase tracking-widest shadow-lg">View Master Timeline</div>
                  </button>
                )}
              </div>
            </div>
            <div className="space-y-1">
              <span className="text-[10px] font-black uppercase tracking-[0.3em] text-twice-magenta drop-shadow-[0_0_5px_#FF1988]">Timeline Range</span>
              <h3 className="text-2xl font-black text-white tracking-tighter italic uppercase flex items-center gap-4">
                {clampedStart === clampedEnd ? (
                  <span>#{clampedStart.toString().padStart(2, '0')} {getSongName(clampedStart)}</span>
                ) : (
                  <>
                    <span className="text-twice-apricot">#{clampedStart.toString().padStart(2, '0')}</span>
                    <span className="text-gray-600 text-sm normal-case not-italic tracking-normal font-bold px-2">TO</span>
                    <span className="text-twice-apricot">#{clampedEnd.toString().padStart(2, '0')}</span>
                  </>
                )}
              </h3>
            </div>
          </div>
          <div className="text-right bg-slate-800/50 px-4 py-2 rounded-2xl border border-white/5">
            <span className="text-[9px] font-black text-gray-500 uppercase tracking-widest block text-white">Selected Window</span>
            <p className="text-sm text-white font-black">{clampedEnd - clampedStart + 1} TRACKS</p>
          </div>
        </div>

        <div className="relative h-36 flex items-start mt-4">
          <div className="absolute left-[10px] right-[10px] h-1.5 bg-slate-950 rounded-full border border-white/5 top-3"></div>
          <div 
            className="absolute h-1.5 bg-twice-magenta shadow-[0_0_20px_#FF1988] rounded-full z-10 transition-all duration-300 top-3 pointer-events-none"
            style={{ 
              left: `calc(10px + ${calculatePercent(clampedStart)} * (100% - 20px) / 100)`, 
              width: `calc((${calculatePercent(clampedEnd)} - ${calculatePercent(clampedStart)}) * (100% - 20px) / 100)` 
            }}
          ></div>
          <input
            type="range" min={minOrder} max={maxOrder} step="1" value={clampedStart} onChange={handleStartChange}
            className="absolute w-full h-1.5 appearance-none bg-transparent pointer-events-none z-30 cursor-pointer top-3 accent-white [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:border-4 [&::-webkit-slider-thumb]:border-twice-magenta [&::-webkit-slider-thumb]:shadow-[0_0_10px_rgba(0,0,0,0.5)] [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:hover:scale-125"
          />
          <input
            type="range" min={minOrder} max={maxOrder} step="1" value={clampedEnd} onChange={handleEndChange}
            className="absolute w-full h-1.5 appearance-none bg-transparent pointer-events-none z-30 cursor-pointer top-3 accent-white [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:border-4 [&::-webkit-slider-thumb]:border-twice-magenta [&::-webkit-slider-thumb]:shadow-[0_0_10px_rgba(0,0,0,0.5)] [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:hover:scale-125"
          />
          <div className="absolute left-[10px] right-[10px] top-3 bottom-0 pointer-events-none">
            {displaySongs.map((song) => {
              const isActive = song.order >= clampedStart && song.order <= clampedEnd;
              const isMajor = song.order % 5 === 0 || song.order === 1 || song.order === maxOrder;
              const isBoundary = song.order === clampedStart || song.order === clampedEnd;
              
              // 모바일/태블릿에서는 주요 틱과 경계만 텍스트를 보여줌
              const shouldShowText = isBoundary || isMajor;

              return (
                <div key={song.id} className="absolute top-0 h-full transition-all duration-500" style={{ left: `${calculatePercent(song.order)}%` }}>
                  <div className={`w-px mx-auto transition-all duration-500 ${isActive ? 'h-6 bg-twice-magenta shadow-[0_0_8px_#FF1988]' : isMajor ? 'h-4 bg-slate-700' : 'h-2 bg-slate-800'}`}></div>
                  <div 
                    className={`absolute top-8 left-0 origin-top-left rotate-45 transition-all duration-500 whitespace-nowrap 
                      ${isActive ? 'text-white text-[9px] font-black opacity-100 scale-105' : isMajor ? 'text-gray-500 text-[8px] font-bold opacity-60' : 'text-gray-700 text-[7px] font-medium opacity-30'}
                      ${!shouldShowText ? 'hidden lg:block' : ''}
                    `} 
                    style={{ textShadow: isActive ? '0 0 10px rgba(255, 25, 136, 0.4)' : 'none' }}
                  >
                    <span className="mr-2 opacity-40 font-mono">#{song.order.toString().padStart(2, '0')}</span>
                    {song.name}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Setlist Timeline Editor (Added below slider) */}
        {activeConcert && activeConcert.setlist && activeConcert.setlist.length > 0 && (
          <div className="pt-8 border-t border-white/5 animate-in fade-in slide-in-from-top-4 duration-500">
            <div className="flex flex-col md:flex-row items-center gap-6 bg-slate-950/40 p-6 rounded-[2rem] border border-white/5">
              <div className="flex items-center gap-4 shrink-0">
                <div className="p-3 bg-twice-magenta/10 rounded-2xl">
                  <Clock className="h-5 w-5 text-twice-magenta" />
                </div>
                <div>
                  <h4 className="text-xs font-black text-white uppercase tracking-widest">Setlist Sync Editor</h4>
                  <p className="text-[10px] text-gray-500 font-bold uppercase tracking-tight">Fine-tune track timestamps</p>
                </div>
              </div>

              <div className="flex-grow grid grid-cols-1 sm:grid-cols-2 gap-4 w-full">
                <div className="relative group/edit">
                  <select 
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-4 pr-10 py-3 text-xs text-white font-bold outline-none focus:ring-2 focus:ring-twice-magenta transition-all appearance-none cursor-pointer"
                    value={selectedItemId || ""}
                    onChange={handleItemSelect}
                  >
                    {activeConcert.setlist.map((item, idx) => (
                      <option key={item.id} value={item.id}>
                        #{ (idx + 1).toString().padStart(2, '0') } - {item.event_name || item.song?.name || "Unknown"}
                      </option>
                    ))}
                  </select>
                  <div className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none text-gray-600 group-hover/edit:text-twice-magenta transition-colors">
                    <div className="w-1.5 h-1.5 border-r-2 border-b-2 border-current rotate-45"></div>
                  </div>
                </div>

                <div className="flex gap-2">
                  <div className="relative flex-grow">
                    <input 
                      type="number"
                      step="0.01"
                      placeholder="Seconds (e.g. 324.5)"
                      value={editTime}
                      onChange={(e) => setEditTime(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-4 py-3 text-xs text-white font-mono font-bold outline-none focus:ring-2 focus:ring-twice-magenta transition-all"
                    />
                  </div>
                  <button 
                    onClick={handleUpdate}
                    disabled={isUpdating}
                    className={`flex items-center justify-center gap-2 px-6 py-3 rounded-xl font-black uppercase tracking-widest text-[10px] transition-all shadow-lg ${adminKey ? 'bg-twice-magenta hover:bg-twice-magenta/90 text-white shadow-twice-magenta/20' : 'bg-slate-800 hover:bg-slate-700 text-twice-magenta border border-slate-700'}`}
                  >
                    {adminKey ? <Save className="h-4 w-4" /> : <Send className="h-4 w-4" />}
                    {isUpdating ? '...' : (adminKey ? 'APPLY' : 'SUGGEST')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
      {showTimeline && activeConcert && (
        <ConcertTimelineModal concert={activeConcert} onClose={() => setShowTimeline(false)} />
      )}
    </div>
  );
};

export default SetlistSlider;
