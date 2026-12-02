import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { RefreshCw, Trash2, Check, ExternalLink, MessageSquare } from 'lucide-react';
import { API_BASE_URL } from '../constants';
import { useAuth } from '../context/AuthContext';

export interface FeedbackAdminItem {
  id: number;
  category: string;
  message: string;
  nickname?: string | null;
  page_url?: string | null;
  video_id?: number | null;
  viewport?: string | null;
  user_agent?: string | null;
  status: 'new' | 'planned' | 'done' | 'dismissed';
  admin_reply?: string | null;
  resolved_at?: string | null;
  created_at: string;
}

const STATUS_OPTIONS: Array<{ value: FeedbackAdminItem['status']; label: string }> = [
  { value: 'new', label: 'New' },
  { value: 'planned', label: 'Planned' },
  { value: 'done', label: 'Done' },
  { value: 'dismissed', label: 'Dismissed' },
];

const CATEGORY_LABELS: Record<string, string> = {
  feature: '기능 제안',
  bug: '버그 · 싱크',
  concert_request: '콘서트 요청',
  other: '기타',
};

export const AdminFeedbackPanel: React.FC = () => {
  const { adminKey } = useAuth();
  const [items, setItems] = useState<FeedbackAdminItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('new');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<number, { status: FeedbackAdminItem['status']; admin_reply: string }>>({});
  const [savingId, setSavingId] = useState<number | null>(null);

  const fetchFeedback = useCallback(async () => {
    if (!adminKey) {
      setErrorMsg('Admin Key가 설정되지 않았습니다.');
      return;
    }
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams({ limit: '200' });
      if (statusFilter !== 'all') params.set('status', statusFilter);
      const res = await axios.get<FeedbackAdminItem[]>(`${API_BASE_URL}/admin/feedback?${params.toString()}`, {
        headers: { 'X-Admin-Key': adminKey },
      });
      const list = Array.isArray(res.data) ? res.data : [];
      setItems(list);
      const nextDrafts: Record<number, { status: FeedbackAdminItem['status']; admin_reply: string }> = {};
      for (const item of list) {
        nextDrafts[item.id] = {
          status: item.status,
          admin_reply: item.admin_reply || '',
        };
      }
      setDrafts(nextDrafts);
    } catch (err: unknown) {
      if (axios.isAxiosError(err) && err.response?.data?.detail) {
        setErrorMsg(String(err.response.data.detail));
      } else {
        setErrorMsg('피드백 목록을 불러오지 못했습니다.');
      }
    } finally {
      setIsLoading(false);
    }
  }, [adminKey, statusFilter]);

  useEffect(() => {
    fetchFeedback();
  }, [fetchFeedback]);

  const handleSave = async (id: number) => {
    const draft = drafts[id];
    if (!draft || !adminKey) return;
    setSavingId(id);
    try {
      const res = await axios.patch<FeedbackAdminItem>(
        `${API_BASE_URL}/admin/feedback/${id}`,
        {
          status: draft.status,
          admin_reply: draft.admin_reply,
        },
        { headers: { 'X-Admin-Key': adminKey } }
      );
      setItems((prev) => prev.map((it) => (it.id === id ? res.data : it)));
    } catch {
      setErrorMsg(`피드백 #${id} 저장에 실패했습니다.`);
    } finally {
      setSavingId(null);
    }
  };

  const handleDelete = async (id: number) => {
    if (!adminKey) return;
    if (!window.confirm(`피드백 #${id}을(를) 영구 삭제할까요?`)) return;
    try {
      await axios.delete(`${API_BASE_URL}/admin/feedback/${id}`, {
        headers: { 'X-Admin-Key': adminKey },
      });
      setItems((prev) => prev.filter((it) => it.id !== id));
    } catch {
      setErrorMsg(`피드백 #${id} 삭제에 실패했습니다.`);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div className="flex flex-wrap items-center gap-2">
          {(['new', 'planned', 'done', 'dismissed', 'all'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider border transition-colors ${
                statusFilter === st
                  ? 'bg-twice-magenta/20 text-twice-apricot border-twice-magenta/60'
                  : 'bg-slate-900 text-gray-400 border-slate-800 hover:text-white'
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={fetchFeedback}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-gray-200"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          새로고침 ({items.length})
        </button>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
          {errorMsg}
        </div>
      )}

      {items.length === 0 && !isLoading ? (
        <div className="py-16 text-center text-gray-500 text-sm flex flex-col items-center gap-2">
          <MessageSquare className="h-8 w-8 text-slate-700" />
          <span>해당 상태의 피드백이 없습니다.</span>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const draft = drafts[item.id] || {
              status: item.status,
              admin_reply: item.admin_reply || '',
            };
            return (
              <div
                key={item.id}
                className="rounded-2xl border border-slate-800 bg-slate-900/50 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-gray-500">#{item.id}</span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-800 text-twice-apricot font-bold text-[11px]">
                      {CATEGORY_LABELS[item.category] || item.category}
                    </span>
                    <span className="text-gray-400 font-semibold">
                      {item.nickname || '익명'}
                    </span>
                    {item.video_id && (
                      <Link
                        to={`/video/${item.video_id}`}
                        className="inline-flex items-center gap-1 text-twice-magenta hover:underline font-mono"
                      >
                        video #{item.video_id} <ExternalLink className="h-3 w-3" />
                      </Link>
                    )}
                    {item.viewport && (
                      <span className="font-mono text-[11px] text-gray-500">
                        {item.viewport}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-gray-500">
                    {new Date(item.created_at).toLocaleString()}
                  </span>
                </div>

                <p className="text-sm text-white whitespace-pre-wrap break-words leading-relaxed">
                  {item.message}
                </p>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                  <select
                    value={draft.status}
                    onChange={(e) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [item.id]: {
                          ...draft,
                          status: e.target.value as FeedbackAdminItem['status'],
                        },
                      }))
                    }
                    className="rounded-xl bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs text-white focus:outline-none focus:border-twice-magenta"
                  >
                    {STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  <input
                    type="text"
                    value={draft.admin_reply}
                    onChange={(e) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [item.id]: { ...draft, admin_reply: e.target.value },
                      }))
                    }
                    placeholder="공개 Changelog에 표시할 운영자 코멘트..."
                    className="flex-1 rounded-xl bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-twice-magenta"
                  />

                  <button
                    type="button"
                    onClick={() => handleSave(item.id)}
                    disabled={savingId === item.id}
                    className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-xl bg-twice-magenta hover:bg-pink-600 text-xs font-bold text-white disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" />
                    {savingId === item.id ? '저장 중' : '저장'}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDelete(item.id)}
                    aria-label={`피드백 ${item.id} 삭제`}
                    className="inline-flex items-center justify-center p-1.5 rounded-xl bg-slate-800 hover:bg-rose-600/80 text-gray-400 hover:text-white transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default AdminFeedbackPanel;
