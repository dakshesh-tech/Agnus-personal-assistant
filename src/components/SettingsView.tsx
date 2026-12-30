import React, { useEffect, useState } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import {
  ACCENT_PALETTES,
  MEMORY_CATEGORY_LABELS,
  TIMEZONE_OPTIONS,
  type AccentColor,
  type AgnusModel,
  type AiIntensity,
  type CommunicationStyle,
  type HabitItem,
  type HabitStatus,
  type HabitType,
  type MemoryCategory,
  type MemoryItem,
  type UserProfile,
} from '../types';
import { testAiConnection } from '../lib/api';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsViewProps {
  profile: UserProfile;
  todayDate: string;
  memories: MemoryItem[];
  habits: HabitItem[];
  onUpdatePreferences: (
    updates: Partial<{
      preferredName: string;
      nickname: string;
      communicationStyle: CommunicationStyle;
      aiIntensity: AiIntensity;
      timezone: string;
      accentColor: AccentColor;
      model: AgnusModel;
    }>
  ) => Promise<void>;
  onAddMemory: (category: MemoryCategory, content: string, sourceDate: string) => Promise<void>;
  onUpdateMemory: (id: string, category: MemoryCategory, content: string) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
  onClearMemories: () => Promise<void>;
  onAddHabit: (name: string, type: HabitType, notes: string) => Promise<void>;
  onUpdateHabit: (
    id: string,
    updates: { name: string; type: HabitType; notes: string; status: HabitStatus }
  ) => Promise<void>;
  onDeleteHabit: (id: string) => Promise<void>;
  onSignOut: () => Promise<void>;
  onDeleteAccount: () => Promise<void>;
}

const STYLES: Array<{ value: CommunicationStyle; label: string }> = [
  { value: 'natural', label: 'Natural' },
  { value: 'concise', label: 'Concise' },
  { value: 'reflective', label: 'Reflective' },
  { value: 'analytical', label: 'Analytical' },
];

const INTENSITIES: Array<{ value: AiIntensity; label: string; desc: string }> = [
  { value: 'gentle', label: 'Gentle', desc: 'Softer pacing with warmth before directness.' },
  { value: 'balanced', label: 'Balanced', desc: 'Empathy paired with honest perspective.' },
  { value: 'straightforward', label: 'Straightforward', desc: 'Direct accountability without cushioning.' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  profile,
  todayDate,
  memories,
  habits,
  onUpdatePreferences,
  onAddMemory,
  onUpdateMemory,
  onDeleteMemory,
  onClearMemories,
  onAddHabit,
  onUpdateHabit,
  onDeleteHabit,
  onSignOut,
  onDeleteAccount,
}) => {
  const [preferredName, setPreferredName] = useState(profile.preferredName);
  const [nickname, setNickname] = useState(profile.nickname);
  const [savedFlag, setSavedFlag] = useState(false);

  // AI test connection state
  const [testingAi, setTestingAi] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  // Memory management state
  const [showAddMemory, setShowAddMemory] = useState(false);
  const [newMemCat, setNewMemCat] = useState<MemoryCategory>('personal');
  const [newMemText, setNewMemText] = useState('');
  const [editingMemId, setEditingMemId] = useState<string | null>(null);
  const [editMemCat, setEditMemCat] = useState<MemoryCategory>('personal');
  const [editMemText, setEditMemText] = useState('');
  const [confirmClearMem, setConfirmClearMem] = useState(false);

  // Habits management state
  const [showAddHabit, setShowAddHabit] = useState(false);
  const [newHabitName, setNewHabitName] = useState('');
  const [newHabitType, setNewHabitType] = useState<HabitType>('build');
  const [newHabitNotes, setNewHabitNotes] = useState('');

  // Account deletion state
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deletePhrase, setDeletePhrase] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);

  useEffect(() => {
    setPreferredName(profile.preferredName);
    setNickname(profile.nickname);
  }, [profile.preferredName, profile.nickname]);

  const flashSaved = () => {
    setSavedFlag(true);
    window.setTimeout(() => setSavedFlag(false), 1800);
  };

  const handleSaveNames = async () => {
    if (
      preferredName.trim() === profile.preferredName &&
      nickname.trim() === profile.nickname
    ) {
      return;
    }
    await onUpdatePreferences({ preferredName: preferredName.trim(), nickname: nickname.trim() });
    flashSaved();
  };

  const handleTestConnection = async () => {
    setTestingAi(true);
    setTestResult(null);
    try {
      const res = await testAiConnection(profile.model);
      if (res.ok) {
        setTestResult({
          ok: true,
          text: `Connected to ${res.model} (${res.latencyMs} ms).`,
        });
      } else {
        setTestResult({ ok: false, text: res.error || 'Connection check failed.' });
      }
    } catch (err) {
      setTestResult({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to reach server.',
      });
    } finally {
      setTestingAi(false);
    }
  };

  const handleSaveNewMemory = async () => {
    if (!newMemText.trim()) return;
    await onAddMemory(newMemCat, newMemText.trim(), todayDate);
    setNewMemText('');
    setShowAddMemory(false);
  };

  const handleSaveEditMemory = async (id: string) => {
    if (!editMemText.trim()) return;
    await onUpdateMemory(id, editMemCat, editMemText.trim());
    setEditingMemId(null);
  };

  const handleSaveNewHabit = async () => {
    if (!newHabitName.trim()) return;
    await onAddHabit(newHabitName.trim(), newHabitType, newHabitNotes.trim());
    setNewHabitName('');
    setNewHabitNotes('');
    setShowAddHabit(false);
  };

  const handleDeleteAccountConfirm = async () => {
    if (deletePhrase.trim() !== 'DELETE') return;
    setAccountError(null);
    setDeletingAccount(true);
    try {
      await onDeleteAccount();
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : 'Could not delete account.');
      setDeletingAccount(false);
    }
  };

  const tzOptions = TIMEZONE_OPTIONS.includes(profile.timezone)
    ? TIMEZONE_OPTIONS
    : [profile.timezone, ...TIMEZONE_OPTIONS];

  return (
    <div className="flex h-full min-h-0 flex-col bg-black animate-agnus-in">
      <header className="sticky top-0 z-20 flex h-[56px] shrink-0 items-center justify-between border-b border-white/[0.08] bg-black/90 px-4 backdrop-blur-md lg:px-8">
        <h1 className="text-[15px] font-semibold tracking-tight text-white">Settings</h1>
        {savedFlag && (
          <span className="inline-flex items-center gap-1.5 text-xs" style={{ color: 'var(--agnus-accent)' }}>
            <Check className="h-3.5 w-3.5" />
            Saved
          </span>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-8 lg:px-8 lg:py-10">
        <div className="mx-auto max-w-2xl space-y-12 pb-16">
          {/* Personalisation */}
          <section>
            <h2 className="text-xs font-semibold tracking-wide text-zinc-400">Personalisation</h2>
            <div className="mt-4 divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#111111] px-5">
              <div className="py-4">
                <label htmlFor="pref-name" className="block text-sm font-medium text-white">
                  Preferred name
                </label>
                <input
                  id="pref-name"
                  type="text"
                  value={preferredName}
                  maxLength={80}
                  onChange={(e) => setPreferredName(e.target.value)}
                  onBlur={() => void handleSaveNames()}
                  placeholder="How you introduce yourself"
                  className="mt-2 w-full rounded-xl border border-white/[0.08] bg-[#181818] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-white/25 focus:outline-none"
                />
              </div>

              <div className="py-4">
                <label htmlFor="nickname" className="block text-sm font-medium text-white">
                  What Agnus calls you
                </label>
                <input
                  id="nickname"
                  type="text"
                  value={nickname}
                  maxLength={60}
                  onChange={(e) => setNickname(e.target.value)}
                  onBlur={() => void handleSaveNames()}
                  placeholder="Optional nickname or first name"
                  className="mt-2 w-full rounded-xl border border-white/[0.08] bg-[#181818] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-white/25 focus:outline-none"
                />
              </div>

              <div className="py-4">
                <p className="text-sm font-medium text-white">Communication style</p>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {STYLES.map((opt) => {
                    const active = profile.communicationStyle === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={async () => {
                          await onUpdatePreferences({ communicationStyle: opt.value });
                          flashSaved();
                        }}
                        className={`min-h-[40px] rounded-xl px-3 py-2 text-xs font-medium transition ${
                          active
                            ? 'text-black'
                            : 'border border-white/[0.08] bg-[#181818] text-zinc-300 hover:bg-[#222222] hover:text-white'
                        }`}
                        style={active ? { backgroundColor: 'var(--agnus-accent)' } : undefined}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="py-4">
                <p className="text-sm font-medium text-white">Personality intensity</p>
                <div className="mt-3 space-y-2">
                  {INTENSITIES.map((opt) => {
                    const active = profile.aiIntensity === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={async () => {
                          await onUpdatePreferences({ aiIntensity: opt.value });
                          flashSaved();
                        }}
                        className={`flex w-full items-center justify-between gap-4 rounded-xl border px-4 py-3 text-left transition ${
                          active
                            ? 'bg-[#181818]'
                            : 'border-white/[0.06] bg-transparent hover:bg-[#181818]/60'
                        }`}
                        style={
                          active
                            ? { borderColor: 'color-mix(in srgb, var(--agnus-accent) 60%, transparent)' }
                            : undefined
                        }
                      >
                        <div>
                          <p className="text-sm font-medium text-white">{opt.label}</p>
                          <p className="mt-0.5 text-xs text-zinc-400">{opt.desc}</p>
                        </div>
                        {active && (
                          <Check className="h-4 w-4 shrink-0" style={{ color: 'var(--agnus-accent)' }} />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="py-4">
                <label htmlFor="timezone-select" className="block text-sm font-medium text-white">
                  Timezone
                </label>
                <p className="mt-0.5 text-xs text-zinc-400">
                  Determines when your day ends and when midnight journals are generated.
                </p>
                <select
                  id="timezone-select"
                  value={profile.timezone}
                  onChange={async (e) => {
                    await onUpdatePreferences({ timezone: e.target.value });
                    flashSaved();
                  }}
                  className="mt-2.5 w-full rounded-xl border border-white/[0.08] bg-[#181818] px-3.5 py-2.5 text-sm text-white focus:border-white/25 focus:outline-none"
                >
                  {tzOptions.map((tz) => (
                    <option key={tz} value={tz} className="bg-[#181818] text-white">
                      {tz}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          {/* AI Configuration */}
          <section>
            <h2 className="text-xs font-semibold tracking-wide text-zinc-400">AI Configuration</h2>
            <div className="mt-4 divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#111111] px-5">
              <div className="py-4">
                <label htmlFor="model-select" className="block text-sm font-medium text-white">
                  Gemini model
                </label>
                <select
                  id="model-select"
                  value={profile.model}
                  onChange={async (e) => {
                    await onUpdatePreferences({ model: e.target.value as AgnusModel });
                    flashSaved();
                  }}
                  className="mt-2.5 w-full rounded-xl border border-white/[0.08] bg-[#181818] px-3.5 py-2.5 text-sm text-white focus:border-white/25 focus:outline-none"
                >
                  <option value="gemini-helium" className="bg-[#181818] text-white">
                    Gemini Helium (Recommended for depth & reflection)
                  </option>
                  <option value="gemini-3.5-flash-lite" className="bg-[#181818] text-white">
                    Gemini 3.5 Flash Lite (Fastest responses)
                  </option>
                </select>
              </div>

              <div className="py-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-white">Connection</p>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      Free-tier Gemini models only · Credentials stored securely on the server.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleTestConnection()}
                    disabled={testingAi}
                    className="min-h-[40px] rounded-xl border border-white/12 bg-[#181818] px-4 py-2 text-xs font-medium text-white transition hover:bg-[#222222] disabled:opacity-50"
                  >
                    {testingAi ? 'Testing…' : 'Test connection'}
                  </button>
                </div>
                {testResult && (
                  <p
                    className={`mt-3 text-xs tabular-nums ${
                      testResult.ok ? 'text-zinc-300' : 'text-red-400'
                    }`}
                  >
                    {testResult.text}
                  </p>
                )}
              </div>
            </div>
          </section>

          {/* Long-Term Memory */}
          <section>
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-xs font-semibold tracking-wide text-zinc-400">
                Long-Term Memory · <span className="tabular-nums">{memories.length}</span>
              </h2>
              <div className="flex items-center gap-2">
                {memories.length > 0 && !confirmClearMem && (
                  <button
                    type="button"
                    onClick={() => setConfirmClearMem(true)}
                    className="text-xs text-zinc-500 transition hover:text-red-400"
                  >
                    Clear all
                  </button>
                )}
                {confirmClearMem && (
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={async () => {
                        await onClearMemories();
                        setConfirmClearMem(false);
                      }}
                      className="font-medium text-red-400 hover:text-red-300"
                    >
                      Confirm clear
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearMem(false)}
                      className="text-zinc-400 hover:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setShowAddMemory((v) => !v)}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/10 bg-[#181818] px-3 text-xs font-medium text-zinc-200 transition hover:bg-[#222222] hover:text-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </button>
              </div>
            </div>

            <div className="mt-4 rounded-2xl border border-white/[0.08] bg-[#111111] px-5">
              {showAddMemory && (
                <div className="border-b border-white/[0.07] py-4 space-y-3">
                  <select
                    value={newMemCat}
                    onChange={(e) => setNewMemCat(e.target.value as MemoryCategory)}
                    className="w-full rounded-xl border border-white/[0.08] bg-[#181818] px-3 py-2 text-xs text-white focus:outline-none"
                  >
                    {Object.entries(MEMORY_CATEGORY_LABELS).map(([k, label]) => (
                      <option key={k} value={k} className="bg-[#181818]">
                        {label}
                      </option>
                    ))}
                  </select>
                  <textarea
                    value={newMemText}
                    onChange={(e) => setNewMemText(e.target.value)}
                    rows={2}
                    maxLength={600}
                    placeholder="Something meaningful Agnus should remember…"
                    className="w-full resize-none rounded-xl border border-white/[0.08] bg-[#181818] px-3 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-white/25 focus:outline-none"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddMemory(false);
                        setNewMemText('');
                      }}
                      className="rounded-lg px-3 py-1.5 text-xs text-zinc-400 hover:text-white"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveNewMemory()}
                      className="rounded-lg px-3.5 py-1.5 text-xs font-semibold text-black"
                      style={{ backgroundColor: 'var(--agnus-accent)' }}
                    >
                      Save
                    </button>
                  </div>
                </div>
              )}

              {memories.length === 0 ? (
                <p className="py-6 text-sm leading-relaxed text-zinc-500">
                  No memories stored yet. As you talk, Agnus remembers meaningful goals, patterns, relationships, and lessons automatically.
                </p>
              ) : (
                <div className="divide-y divide-white/[0.07]">
                  {memories.map((mem) => (
                    <div key={mem.id} className="py-4">
                      {editingMemId === mem.id ? (
                        <div className="space-y-3">
                          <select
                            value={editMemCat}
                            onChange={(e) => setEditMemCat(e.target.value as MemoryCategory)}
                            className="w-full rounded-xl border border-white/[0.08] bg-[#181818] px-3 py-2 text-xs text-white focus:outline-none"
                          >
                            {Object.entries(MEMORY_CATEGORY_LABELS).map(([k, label]) => (
                              <option key={k} value={k} className="bg-[#181818]">
                                {label}
                              </option>
                            ))}
                          </select>
                          <textarea
                            value={editMemText}
                            onChange={(e) => setEditMemText(e.target.value)}
                            rows={2}
                            maxLength={600}
                            className="w-full resize-none rounded-xl border border-white/[0.08] bg-[#181818] px-3 py-2 text-sm text-white focus:border-white/25 focus:outline-none"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingMemId(null)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/5 hover:text-white"
                              aria-label="Cancel edit"
                            >
                              <X className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleSaveEditMemory(mem.id)}
                              className="rounded-lg px-3 py-1.5 text-xs font-semibold text-black"
                              style={{ backgroundColor: 'var(--agnus-accent)' }}
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-4">
                          <div className="min-w-0">
                            <p className="text-xs text-zinc-500">
                              {MEMORY_CATEGORY_LABELS[mem.category]}
                              <span className="mx-1.5 text-zinc-700" aria-hidden="true">
                                ·
                              </span>
                              <span className="tabular-nums">{mem.sourceDate}</span>
                            </p>
                            <p className="mt-1.5 text-sm leading-relaxed text-zinc-200">
                              {mem.content}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMemId(mem.id);
                                setEditMemCat(mem.category);
                                setEditMemText(mem.content);
                              }}
                              className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-white/5 hover:text-white"
                              aria-label="Edit memory"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void onDeleteMemory(mem.id)}
                              className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-white/5 hover:text-red-400"
                              aria-label="Delete memory"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Habits */}
          <section>
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-xs font-semibold tracking-wide text-zinc-400">
                Habits & Goals · <span className="tabular-nums">{habits.length}</span>
              </h2>
              <button
                type="button"
                onClick={() => setShowAddHabit((v) => !v)}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/10 bg-[#181818] px-3 text-xs font-medium text-zinc-200 transition hover:bg-[#222222] hover:text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>

            <div className="mt-4 rounded-2xl border border-white/[0.08] bg-[#111111] px-5">
              {showAddHabit && (
                <div className="space-y-3 border-b border-white/[0.07] py-4">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setNewHabitType('build')}
                      className={`rounded-xl py-2 text-xs font-medium transition ${
                        newHabitType === 'build'
                          ? 'text-black'
                          : 'border border-white/[0.08] bg-[#181818] text-zinc-300'
                      }`}
                      style={newHabitType === 'build' ? { backgroundColor: 'var(--agnus-accent)' } : undefined}
                    >
                      Build habit
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewHabitType('break')}
                      className={`rounded-xl py-2 text-xs font-medium transition ${
                        newHabitType === 'break'
                          ? 'text-black'
                          : 'border border-white/[0.08] bg-[#181818] text-zinc-300'
                      }`}
                      style={newHabitType === 'break' ? { backgroundColor: 'var(--agnus-accent)' } : undefined}
                    >
                      Break habit
                    </button>
                  </div>
                  <input
                    type="text"
                    value={newHabitName}
                    onChange={(e) => setNewHabitName(e.target.value)}
                    maxLength={120}
                    placeholder="e.g., Read 20 minutes before sleep"
                    className="w-full rounded-xl border border-white/[0.08] bg-[#181818] px-3 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-white/25 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newHabitNotes}
                    onChange={(e) => setNewHabitNotes(e.target.value)}
                    maxLength={500}
                    placeholder="Optional trigger or note"
                    className="w-full rounded-xl border border-white/[0.08] bg-[#181818] px-3 py-2 text-xs text-white placeholder:text-zinc-600 focus:border-white/25 focus:outline-none"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddHabit(false)}
                      className="rounded-lg px-3 py-1.5 text-xs text-zinc-400 hover:text-white"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveNewHabit()}
                      className="rounded-lg px-3.5 py-1.5 text-xs font-semibold text-black"
                      style={{ backgroundColor: 'var(--agnus-accent)' }}
                    >
                      Save
                    </button>
                  </div>
                </div>
              )}

              {habits.length === 0 ? (
                <p className="py-6 text-sm leading-relaxed text-zinc-500">
                  Add habits you are building or breaking so Agnus can hold them in context over time.
                </p>
              ) : (
                <div className="divide-y divide-white/[0.07]">
                  {habits.map((h) => (
                    <div key={h.id} className="flex items-center justify-between gap-4 py-4">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white">{h.name}</p>
                        <p className="mt-0.5 text-xs text-zinc-500">
                          {h.type === 'build' ? 'Building' : 'Breaking'}
                          {h.notes ? ` · ${h.notes}` : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <select
                          value={h.status}
                          onChange={(e) =>
                            void onUpdateHabit(h.id, {
                              name: h.name,
                              type: h.type,
                              notes: h.notes,
                              status: e.target.value as HabitStatus,
                            })
                          }
                          className="rounded-lg border border-white/[0.08] bg-[#181818] px-2.5 py-1.5 text-xs text-zinc-300 focus:outline-none"
                          aria-label={`Status for ${h.name}`}
                        >
                          <option value="active" className="bg-[#181818]">Active</option>
                          <option value="paused" className="bg-[#181818]">Paused</option>
                          <option value="achieved" className="bg-[#181818]">Achieved</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => void onDeleteHabit(h.id)}
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-white/5 hover:text-red-400"
                          aria-label={`Delete ${h.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Appearance */}
          <section>
            <h2 className="text-xs font-semibold tracking-wide text-zinc-400">Appearance</h2>
            <div className="mt-4 divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#111111] px-5">
              <div className="flex items-center justify-between py-4">
                <div>
                  <p className="text-sm font-medium text-white">Theme</p>
                  <p className="mt-0.5 text-xs text-zinc-400">Pure black dark canvas</p>
                </div>
                <span className="text-xs text-zinc-500">Dark (default)</span>
              </div>

              <div className="py-4">
                <p className="text-sm font-medium text-white">Accent colour</p>
                <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {(Object.keys(ACCENT_PALETTES) as AccentColor[]).map((key) => {
                    const p = ACCENT_PALETTES[key];
                    const active = profile.accentColor === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={async () => {
                          await onUpdatePreferences({ accentColor: key });
                          flashSaved();
                        }}
                        className={`flex min-h-[44px] items-center gap-2.5 rounded-xl border px-3 py-2 text-xs font-medium transition ${
                          active
                            ? 'bg-[#181818] text-white'
                            : 'border-white/[0.06] bg-transparent text-zinc-400 hover:bg-[#181818]/60 hover:text-zinc-200'
                        }`}
                        style={active ? { borderColor: p.hex } : undefined}
                      >
                        <span
                          className="h-3.5 w-3.5 shrink-0 rounded-full"
                          style={{ backgroundColor: p.hex }}
                        />
                        <span className="truncate">{p.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <PWAInstallButton variant="row" />
            </div>
          </section>

          {/* Account */}
          <section>
            <h2 className="text-xs font-semibold tracking-wide text-zinc-400">Account</h2>
            <div className="mt-4 divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#111111] px-5">
              <div className="flex items-center justify-between gap-4 py-4">
                <div className="flex min-w-0 items-center gap-3.5">
                  {profile.photoURL ? (
                    <img
                      src={profile.photoURL}
                      alt={profile.displayName}
                      referrerPolicy="no-referrer"
                      className="h-10 w-10 shrink-0 rounded-full object-cover"
                    />
                  ) : (
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#222222] text-sm font-medium text-white">
                      {(profile.preferredName || profile.displayName || 'A').charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-white">{profile.displayName}</p>
                    <p className="truncate text-xs text-zinc-400">{profile.email}</p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  className="shrink-0 min-h-[40px] rounded-xl border border-white/12 bg-[#181818] px-4 py-2 text-xs font-medium text-white transition hover:bg-[#222222]"
                >
                  Sign out
                </button>
              </div>

              <div className="py-4">
                {!showDeleteConfirm ? (
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium text-red-300">Delete account and data</p>
                      <p className="mt-0.5 text-xs text-zinc-500">
                        Permanently removes your conversations, journals, memories, and habits.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowDeleteConfirm(true)}
                      className="shrink-0 rounded-xl border border-red-500/25 px-3.5 py-2 text-xs font-medium text-red-300 transition hover:bg-red-950/30"
                    >
                      Delete
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs leading-relaxed text-zinc-300">
                      This cannot be undone. Type <strong className="text-white">DELETE</strong> to permanently erase your account and all saved records.
                    </p>
                    <input
                      type="text"
                      value={deletePhrase}
                      onChange={(e) => setDeletePhrase(e.target.value)}
                      placeholder="Type DELETE"
                      className="w-full rounded-xl border border-red-500/30 bg-[#181818] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:outline-none"
                    />
                    {accountError && <p className="text-xs text-red-400">{accountError}</p>}
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setShowDeleteConfirm(false);
                          setDeletePhrase('');
                          setAccountError(null);
                        }}
                        className="rounded-lg px-3 py-2 text-xs text-zinc-400 hover:text-white"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={deletePhrase.trim() !== 'DELETE' || deletingAccount}
                        onClick={() => void handleDeleteAccountConfirm()}
                        className="rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {deletingAccount ? 'Deleting…' : 'Permanently delete'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
