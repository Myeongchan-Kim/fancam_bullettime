import React, { useState, useEffect, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import axios from 'axios';
import {
  MessageSquarePlus,
  X,
  Send,
  Sparkles,
  Bug,
  Music,
  MessageCircle,
  CheckCircle2,
  Clock,
  RefreshCw,
} from 'lucide-react';
import { API_BASE_URL } from '../constants';

export type FeedbackCategory = 'feature' | 'bug' | 'concert_request' | 'other';

export interface FeedbackPublicItem {
  id: number;
  category: FeedbackCategory | string;
  message: string;
  nickname?: string | null;
  status: 'new' | 'planned' | 'done' | 'dismissed' | string;
  admin_reply?: string | null;
  resolved_at?: string | null;
  created_at: string;
}

const CATEGORY_OPTIONS: Array<{
  value: FeedbackCategory;
  label: string;
  placeholder: string;
  icon: React.ReactNode;
}> = [
  {
    value: 'feature',
    label: '기능 제안',
    placeholder: '어떤 기능이 있으면 더 편할까요? (예: 단축키, 화면 비율, 화질 설정 등)',
    icon: <Sparkles className="h-3.5 w-3.5" />,
  },
  {
    value: 'bug',
    label: '버그 · 싱크 오류',
    placeholder: '불편했던 점이나 싱크가 안 맞는 영상/구간을 알려주세요.',
    icon: <Bug className="h-3.5 w-3.5" />,
  },
  {
    value: 'concert_request',
    label: '콘서트 · 아티스트 요청',
    placeholder: '추가되었으면 하는 콘서트, 팬미팅, 아티스트를 알려주세요.',
    icon: <Music className="h-3.5 w-3.5" />,
  },
  {
    value: 'other',
    label: '기타 의견',
    placeholder: '자유롭게 의견을 남겨주세요.',
    icon: <MessageCircle className="h-3.5 w-3.5" />,
  },
];

const CATEGORY_LABELS: Record<string, string> = {
  feature: '기능 제안',
  bug: '버그 · 싱크',
  concert_request: '콘서트 요청',
  other: '기타',
};

interface ChatEntry {
  id: string;
  sender: 'bot' | 'user';
  text: string;
  categoryLabel?: string;
}

export const extractVideoIdFromPath = (pathname: string): number | null => {
  const match = pathname.match(/^\/video\/(\d+)/);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) ? parsed : null;
};

export const FeedbackWidget: React.FC = () => {
  const location = useLocation();
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'submit' | 'changelog'>('submit');

  const [category, setCategory] = useState<FeedbackCategory>('feature');
  const [message, setMessage] = useState('');
  const [nickname, setNickname] = useState('');
  const [website, setWebsite] = useState(''); // Honeypot
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [chatHistory, setChatHistory] = useState<ChatEntry[]>([
    {
      id: 'welcome',
      sender: 'bot',
      text: '안녕하세요! 개선 의견, 버그·싱크 오류, 보고 싶은 콘서트를 남겨주시면 매주 모아 업데이트에 반영합니다.',
    },
  ]);

  const [changelog, setChangelog] = useState<FeedbackPublicItem[]>([]);
  const [isLoadingChangelog, setIsLoadingChangelog] = useState(false);
  const [changelogLoaded, setChangelogLoaded] = useState(false);

  const currentVideoId = extractVideoIdFromPath(location.pathname);
  const activeOption = CATEGORY_OPTIONS.find((opt) => opt.value === category) || CATEGORY_OPTIONS[0];

  const fetchChangelog = useCallback(async () => {
    setIsLoadingChangelog(true);
    try {
      const res = await axios.get<FeedbackPublicItem[]>(`${API_BASE_URL}/feedback/changelog?limit=30`);
      setChangelog(Array.isArray(res.data) ? res.data : []);
      setChangelogLoaded(true);
    } catch {
      setChangelog([]);
    } finally {
      setIsLoadingChangelog(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen && activeTab === 'changelog' && !changelogLoaded) {
      fetchChangelog();
    }
  }, [isOpen, activeTab, changelogLoaded, fetchChangelog]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = message.trim();
    if (trimmed.length < 2) {
      setErrorMsg('의견을 2자 이상 입력해주세요.');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);

    const viewport =
      typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : undefined;
    const pageUrl = typeof window !== 'undefined' ? window.location.href : location.pathname;

    try {
      const res = await axios.post<FeedbackPublicItem>(`${API_BASE_URL}/feedback`, {
        category,
        message: trimmed,
        nickname: nickname.trim() || undefined,
        page_url: pageUrl,
        video_id: currentVideoId,
        viewport,
        website: website || undefined,
      });

      const createdId = res.data?.id;
      setChatHistory((prev) => [
        ...prev,
        {
          id: `u-${Date.now()}`,
          sender: 'user',
          text: trimmed,
          categoryLabel: activeOption.label,
        },
        {
          id: `b-${Date.now() + 1}`,
          sender: 'bot',
          text: `의견이 접수되었습니다${createdId ? ` (#${createdId})` : ''}! 매주 취합해 업데이트에 반영하고 "반영된 업데이트" 탭에 공유할게요.`,
        },
      ]);
      setMessage('');
    } catch (err: unknown) {
      if (axios.isAxiosError(err) && err.response?.data?.detail) {
        setErrorMsg(String(err.response.data.detail));
      } else {
        setErrorMsg('전송 중 오류가 발생했습니다. 잠시 후 다시 시도해주세요.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed bottom-5 right-5 z-50 flex flex-col items-end">
      {isOpen && (
        <div
          role="dialog"
          aria-label="피드백 및 업데이트"
          className="mb-3 w-[min(380px,calc(100vw-2rem))] rounded-2xl border border-slate-700/80 bg-slate-900/95 text-white shadow-2xl backdrop-blur-xl overflow-hidden flex flex-col max-h-[min(600px,80vh)]"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 bg-slate-950/80 border-b border-slate-800">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-twice-magenta/20 text-twice-magenta">
                <MessageSquarePlus className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-black tracking-tight text-white leading-none">
                  피드백 &amp; 업데이트
                </h2>
                <p className="text-[10px] text-gray-400 mt-0.5">매주 의견을 모아 개선합니다</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="피드백 창 닫기"
              className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-slate-800 transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Tabs */}
          <div className="grid grid-cols-2 border-b border-slate-800 bg-slate-950/40 text-xs font-bold">
            <button
              type="button"
              onClick={() => setActiveTab('submit')}
              className={`py-2.5 transition-colors border-b-2 ${
                activeTab === 'submit'
                  ? 'border-twice-magenta text-white bg-slate-900/60'
                  : 'border-transparent text-gray-400 hover:text-gray-200'
              }`}
            >
              의견 보내기
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('changelog')}
              className={`py-2.5 transition-colors border-b-2 ${
                activeTab === 'changelog'
                  ? 'border-twice-magenta text-white bg-slate-900/60'
                  : 'border-transparent text-gray-400 hover:text-gray-200'
              }`}
            >
              반영된 업데이트
            </button>
          </div>

          {activeTab === 'submit' ? (
            <div className="flex flex-col flex-1 min-h-0">
              {/* Chat stream */}
              <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5 text-xs">
                {chatHistory.map((entry) => (
                  <div
                    key={entry.id}
                    className={`flex flex-col ${entry.sender === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    {entry.categoryLabel && (
                      <span className="text-[10px] text-gray-400 mb-0.5 px-1">
                        {entry.categoryLabel}
                      </span>
                    )}
                    <div
                      className={`max-w-[88%] rounded-2xl px-3.5 py-2 leading-relaxed whitespace-pre-wrap break-words ${
                        entry.sender === 'user'
                          ? 'bg-twice-magenta text-white rounded-br-sm'
                          : 'bg-slate-800/90 text-gray-200 border border-slate-700/60 rounded-bl-sm'
                      }`}
                    >
                      {entry.text}
                    </div>
                  </div>
                ))}
              </div>

              {/* Guided Input Form */}
              <form
                onSubmit={handleSubmit}
                className="border-t border-slate-800 bg-slate-950/60 p-3 space-y-2.5"
              >
                {/* Category chips */}
                <div className="flex flex-wrap gap-1.5">
                  {CATEGORY_OPTIONS.map((opt) => {
                    const selected = opt.value === category;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setCategory(opt.value)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold transition-all border ${
                          selected
                            ? 'bg-twice-magenta/20 text-twice-apricot border-twice-magenta/70'
                            : 'bg-slate-900 text-gray-400 border-slate-700 hover:text-white'
                        }`}
                      >
                        {opt.icon}
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                {/* Auto-context indicator */}
                {currentVideoId !== null && (
                  <div className="text-[10px] text-gray-400 flex items-center justify-between px-1">
                    <span>현재 보고 있는 영상 #{currentVideoId} 정보 자동 첨부</span>
                  </div>
                )}

                {/* Hidden honeypot */}
                <input
                  type="text"
                  name="website"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  tabIndex={-1}
                  autoComplete="off"
                  aria-hidden="true"
                  className="hidden"
                />

                <input
                  type="text"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  maxLength={40}
                  placeholder="닉네임 (선택, 비워두면 익명)"
                  className="w-full rounded-xl bg-slate-900 border border-slate-700/80 px-3 py-1.5 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-twice-magenta"
                />

                <div className="relative">
                  <textarea
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    rows={3}
                    maxLength={2000}
                    placeholder={activeOption.placeholder}
                    className="w-full resize-none rounded-xl bg-slate-900 border border-slate-700/80 px-3 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-twice-magenta"
                  />
                </div>

                {errorMsg && (
                  <p role="alert" className="text-[11px] text-rose-400 font-medium px-1">
                    {errorMsg}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={isSubmitting || message.trim().length < 2}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-twice-magenta hover:bg-pink-600 disabled:opacity-40 disabled:cursor-not-allowed py-2 text-xs font-black text-white transition-colors"
                >
                  <Send className="h-3.5 w-3.5" />
                  {isSubmitting ? '전송 중...' : '의견 보내기'}
                </button>
              </form>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[11px] text-gray-400">
                  커뮤니티 제보로 반영/예정된 항목
                </span>
                <button
                  type="button"
                  onClick={fetchChangelog}
                  disabled={isLoadingChangelog}
                  className="inline-flex items-center gap-1 text-[11px] text-gray-400 hover:text-white"
                >
                  <RefreshCw className={`h-3 w-3 ${isLoadingChangelog ? 'animate-spin' : ''}`} />
                  새로고침
                </button>
              </div>

              {isLoadingChangelog && changelog.length === 0 ? (
                <div className="py-10 text-center text-gray-400">불러오는 중...</div>
              ) : changelog.length === 0 ? (
                <div className="py-10 text-center text-gray-400 space-y-1">
                  <p>아직 등록된 업데이트 내역이 없습니다.</p>
                  <p className="text-[11px] text-gray-500">첫 번째 개선 의견을 남겨주세요!</p>
                </div>
              ) : (
                changelog.map((item) => {
                  const isDone = item.status === 'done';
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              isDone
                                ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                            }`}
                          >
                            {isDone ? (
                              <CheckCircle2 className="h-3 w-3" />
                            ) : (
                              <Clock className="h-3 w-3" />
                            )}
                            {isDone ? '반영 완료' : '반영 예정'}
                          </span>
                          <span className="text-[10px] text-gray-500 font-semibold">
                            {CATEGORY_LABELS[item.category] || item.category}
                          </span>
                        </div>
                        <span className="text-[10px] text-gray-500">
                          {new Date(item.resolved_at || item.created_at).toLocaleDateString()}
                        </span>
                      </div>

                      <p className="text-gray-200 leading-relaxed whitespace-pre-wrap break-words">
                        {item.message}
                      </p>

                      {item.admin_reply && (
                        <div className="rounded-lg bg-slate-900/90 border border-slate-800 px-2.5 py-1.5 text-[11px] text-twice-apricot">
                          <span className="font-bold mr-1">운영자:</span>
                          {item.admin_reply}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* Floating Launcher Button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label={isOpen ? '피드백 위젯 닫기' : '의견 및 버그 제보 열기'}
        className="inline-flex items-center gap-2 rounded-full bg-twice-magenta hover:bg-pink-600 text-white px-4 py-2.5 text-xs font-black shadow-xl shadow-twice-magenta/30 border border-white/15 transition-transform active:scale-95"
      >
        {isOpen ? (
          <>
            <X className="h-4 w-4" />
            <span>닫기</span>
          </>
        ) : (
          <>
            <MessageSquarePlus className="h-4 w-4" />
            <span>의견 / 제보</span>
          </>
        )}
      </button>
    </div>
  );
};

export default FeedbackWidget;
