import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { CalendarDays, MessageCircle, Settings } from 'lucide-react';
import {
  auth,
  reauthenticateAndDeleteAuthUser,
  signOutAccount,
} from './lib/firebase';
import {
  addHabit,
  addMemory,
  appendChatMessage,
  clearAllMemories,
  commitCompletedJournal,
  deleteAllUserData,
  deleteHabitItem,
  deleteMemoryItem,
  ensureUserProfile,
  getJournalForDate,
  loadConversationDays,
  loadHabits,
  loadJournalEntries,
  loadMemories,
  loadMessagesForDate,
  makeUniqueId,
  setConversationJournalStatus,
  tryAcquireJournalLock,
  updateHabitItem,
  updateMemoryItem,
  updateUserPreferences,
} from './lib/dataService';
import {
  ApiError,
  extractMemoriesFromServer,
  generateJournalOnServer,
  sendChatMessageToServer,
} from './lib/api';
import { getMsUntilNextMidnight, getTodayInTimezone } from './lib/dates';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { AgnusMark } from './components/AgnusMark';
import { AuthGate } from './components/AuthGate';
import { ChatView, type SendMessageResult } from './components/ChatView';
import { CalendarView } from './components/CalendarView';
import { SettingsView } from './components/SettingsView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PWAInstallButton } from './components/PWAInstallButton';
import {
  ACCENT_PALETTES,
  type AccentColor,
  type AgnusModel,
  type AiIntensity,
  type ChatMessage,
  type CommunicationStyle,
  type ConversationDay,
  type HabitItem,
  type HabitStatus,
  type HabitType,
  type JournalEntry,
  type MemoryCategory,
  type MemoryItem,
  type NavTab,
  type UserProfile,
} from './types';

function AgnusShell() {
  const isOnline = useOnlineStatus();
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('chat');
  const [conversationDays, setConversationDays] = useState<ConversationDay[]>([]);
  const [journals, setJournals] = useState<JournalEntry[]>([]);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [habits, setHabits] = useState<HabitItem[]>([]);

  const timezone = profile?.timezone || 'Asia/Kolkata';
  const [todayDate, setTodayDate] = useState(() => getTodayInTimezone('Asia/Kolkata'));
  const [activeChatDate, setActiveChatDate] = useState(() => getTodayInTimezone('Asia/Kolkata'));
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [quotaNotice, setQuotaNotice] = useState(false);

  const reconcilerRunningRef = useRef(false);
  const quotaPausedUntilRef = useRef(0);
  const userTurnCounterRef = useRef(0);
  const lastMemoryExtractAtRef = useRef(0);
  const inFlightSendRef = useRef(false);

  // Sync dynamic accent colour variables cleanly
  useEffect(() => {
    const key: AccentColor = profile?.accentColor || 'gold';
    const palette = ACCENT_PALETTES[key] || ACCENT_PALETTES.gold;
    document.documentElement.style.setProperty('--agnus-accent', palette.hex);
    document.documentElement.style.setProperty('--agnus-accent-soft', palette.softBg);
    document.documentElement.style.setProperty('--agnus-accent-muted', palette.mutedText);
  }, [profile?.accentColor]);

  // Keep todayDate synced to configured timezone
  useEffect(() => {
    const newToday = getTodayInTimezone(timezone);
    setTodayDate((prev) => {
      if (prev !== newToday) {
        setActiveChatDate((curr) => (curr === prev ? newToday : curr));
        return newToday;
      }
      return prev;
    });
  }, [timezone]);

  // Subscribe to Firebase auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setProfile(null);
        setConversationDays([]);
        setJournals([]);
        setMemories([]);
        setHabits([]);
        setMessages([]);
        setActiveTab('chat');
        setChatError(null);
        setQuotaNotice(false);
        quotaPausedUntilRef.current = 0;
        userTurnCounterRef.current = 0;
      }
    });
    return unsub;
  }, []);

  // Load user's private workspace data after sign-in (bounded reads)
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setLoadingWorkspace(true);

    (async () => {
      try {
        const userProfile = await ensureUserProfile(user);
        if (cancelled) return;
        setProfile(userProfile);

        const tzToday = getTodayInTimezone(userProfile.timezone || 'Asia/Kolkata');
        setTodayDate(tzToday);
        setActiveChatDate(tzToday);

        const [days, recentJournals, memoryList, habitList] = await Promise.all([
          loadConversationDays(user.uid),
          loadJournalEntries(user.uid, 30),
          loadMemories(user.uid),
          loadHabits(user.uid),
        ]);
        if (cancelled) return;
        setConversationDays(days);
        setJournals(recentJournals);
        setMemories(memoryList);
        setHabits(habitList);
      } catch (err) {
        console.error('Workspace load error:', err);
      } finally {
        if (!cancelled) setLoadingWorkspace(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user]);

  // Load messages whenever activeChatDate or user changes
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setLoadingMessages(true);
    setChatError(null);
    setQuotaNotice(false);

    loadMessagesForDate(user.uid, activeChatDate, 200)
      .then((list) => {
        if (!cancelled) setMessages(list);
      })
      .catch((err) => {
        console.error('Load messages error:', err);
        if (!cancelled) setMessages([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingMessages(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user, activeChatDate]);

  // Lazy loader for older journal dates beyond initial 30 cached docs
  const handleEnsureJournalLoaded = useCallback(
    async (date: string): Promise<JournalEntry | null> => {
      if (!user) return null;
      const cached = journals.find((j) => j.date === date);
      if (cached) return cached;
      try {
        const loaded = await getJournalForDate(user.uid, date);
        if (loaded) {
          setJournals((prev) =>
            prev.some((j) => j.date === loaded.date)
              ? prev
              : [loaded, ...prev].sort((a, b) => b.date.localeCompare(a.date))
          );
        }
        return loaded;
      } catch {
        return null;
      }
    },
    [user, journals]
  );

  // Safe idempotent post-midnight fallback reconciler using transactional lock
  const reconcilePendingJournals = useCallback(async () => {
    if (!user || !profile || !isOnline || reconcilerRunningRef.current) return;
    if (Date.now() < quotaPausedUntilRef.current) return;

    const currentToday = getTodayInTimezone(profile.timezone || 'Asia/Kolkata');
    const existingJournalDates = new Set(journals.map((j) => j.date));

    const pendingDays = conversationDays
      .filter(
        (d) =>
          d.date < currentToday &&
          d.messageCount > 0 &&
          !d.hasJournal &&
          !existingJournalDates.has(d.date) &&
          d.journalStatus !== 'completed'
      )
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 2); // Limit per sweep to protect free-tier quota

    if (pendingDays.length === 0) return;

    reconcilerRunningRef.current = true;
    try {
      for (const day of pendingDays) {
        if (Date.now() < quotaPausedUntilRef.current) break;

        // Atomic Firestore transaction lock across multiple tabs/devices
        const lockState = await tryAcquireJournalLock(user.uid, day.date);
        if (lockState === 'already_completed') {
          const existingDoc = await getJournalForDate(user.uid, day.date);
          if (existingDoc) {
            setJournals((prev) =>
              prev.some((j) => j.date === existingDoc.date)
                ? prev
                : [existingDoc, ...prev].sort((a, b) => b.date.localeCompare(a.date))
            );
          }
          setConversationDays((prev) =>
            prev.map((c) =>
              c.date === day.date ? { ...c, hasJournal: true, journalStatus: 'completed' } : c
            )
          );
          continue;
        }
        if (lockState !== 'acquired') {
          continue;
        }

        setConversationDays((prev) =>
          prev.map((c) => (c.date === day.date ? { ...c, journalStatus: 'generating' } : c))
        );

        try {
          const dayMessages = await loadMessagesForDate(user.uid, day.date, 300);
          if (dayMessages.length === 0) {
            await setConversationJournalStatus(user.uid, day.date, 'none');
            continue;
          }

          const { journal } = await generateJournalOnServer({
            date: day.date,
            timezone: profile.timezone || 'Asia/Kolkata',
            messages: dayMessages.map((m) => ({
              sender: m.sender,
              content: m.content,
              timestampMs: m.timestampMs,
            })),
            memories: memories.slice(0, 30).map((m) => ({
              category: m.category,
              content: m.content,
            })),
            preferredName: profile.preferredName || profile.nickname || '',
            model: profile.model,
          });

          const saved = await commitCompletedJournal(user.uid, day.date, {
            ...journal,
            messageCount: dayMessages.length,
          });

          setJournals((prev) =>
            [saved, ...prev.filter((j) => j.date !== day.date)].sort((a, b) =>
              b.date.localeCompare(a.date)
            )
          );
          setConversationDays((prev) =>
            prev.map((c) =>
              c.date === day.date ? { ...c, hasJournal: true, journalStatus: 'completed' } : c
            )
          );
        } catch (err) {
          console.error(`Journal generation failed for ${day.date}:`, err);
          await setConversationJournalStatus(user.uid, day.date, 'failed').catch(() => {});
          setConversationDays((prev) =>
            prev.map((c) => (c.date === day.date ? { ...c, journalStatus: 'failed' } : c))
          );
          if (err instanceof ApiError && err.quotaExhausted) {
            const waitMs = Math.max(5 * 60 * 1000, (err.retryAfterSec || 900) * 1000);
            quotaPausedUntilRef.current = Date.now() + waitMs;
            break;
          }
        }
      }
    } finally {
      reconcilerRunningRef.current = false;
    }
  }, [user, profile, isOnline, conversationDays, journals, memories]);

  // Run reconciler once workspace is loaded & whenever connectivity returns
  useEffect(() => {
    if (!loadingWorkspace && profile && isOnline) {
      void reconcilePendingJournals();
    }
  }, [loadingWorkspace, profile?.uid, todayDate, isOnline, reconcilePendingJournals]);

  // Schedule midnight rollover check if the app stays open across 12:00 AM
  useEffect(() => {
    if (!profile) return;
    const ms = getMsUntilNextMidnight(profile.timezone || 'Asia/Kolkata');
    const timer = window.setTimeout(() => {
      const nextToday = getTodayInTimezone(profile.timezone || 'Asia/Kolkata');
      setTodayDate(nextToday);
      setActiveChatDate((curr) => (curr === todayDate ? nextToday : curr));
    }, ms);
    return () => window.clearTimeout(timer);
  }, [profile?.timezone, todayDate]);

  const requestAgnusReply = async (
    sendDate: string,
    userMessage: ChatMessage,
    historySource: ChatMessage[],
    forceSkipMemory?: boolean
  ): Promise<SendMessageResult> => {
    if (!user || !profile) return { saved: true, replied: false };

    // Build compact context (last 14 messages + concise memories) to protect free-tier quota
    let historyForAi = historySource
      .filter((m) => m.id !== userMessage.id)
      .slice(-14)
      .map((m) => ({
        sender: m.sender,
        content: m.content,
        date: m.date,
      }));

    if (historyForAi.length < 4) {
      const recentPastDay = conversationDays.find((d) => d.date < sendDate && d.messageCount > 0);
      if (recentPastDay) {
        const pastMsgs = await loadMessagesForDate(user.uid, recentPastDay.date, 40).catch(() => []);
        const tail = pastMsgs.slice(-4).map((m) => ({
          sender: m.sender,
          content: m.content,
          date: m.date,
        }));
        historyForAi = [...tail, ...historyForAi];
      }
    }

    try {
      const { reply } = await sendChatMessageToServer({
        clientRequestId: userMessage.id,
        message: userMessage.content,
        history: historyForAi,
        memories: memories.slice(0, 30).map((m) => ({ category: m.category, content: m.content })),
        habits: habits
          .filter((h) => h.status === 'active')
          .slice(0, 15)
          .map((h) => ({ name: h.name, type: h.type, notes: h.notes, status: h.status })),
        preferredName: profile.preferredName,
        nickname: profile.nickname,
        communicationStyle: profile.communicationStyle,
        aiIntensity: profile.aiIntensity,
        timezone: profile.timezone,
        model: profile.model,
      });

      const savedReply = await appendChatMessage(user.uid, sendDate, 'agnus', reply);
      setMessages((prev) =>
        prev.some((m) => m.id === savedReply.message.id) ? prev : [...prev, savedReply.message]
      );
      setConversationDays((prev) =>
        prev.map((d) =>
          d.date === sendDate
            ? {
                ...d,
                messageCount: savedReply.newCount,
                lastMessagePreview: reply.slice(0, 200),
                lastMessageAtMs: savedReply.message.timestampMs,
              }
            : d
        )
      );

      // Heavily throttled background memory extraction to conserve free-tier quota
      userTurnCounterRef.current += 1;
      const nowMs = Date.now();
      const cooldownOk = nowMs - lastMemoryExtractAtRef.current > 3 * 60 * 1000;
      const shouldExtract =
        !forceSkipMemory &&
        cooldownOk &&
        nowMs >= quotaPausedUntilRef.current &&
        (userTurnCounterRef.current % 4 === 0 || userMessage.content.length > 220);

      if (shouldExtract) {
        lastMemoryExtractAtRef.current = nowMs;
        const excerpt = [...historySource.slice(-4), userMessage, savedReply.message].map((m) => ({
          sender: m.sender,
          content: m.content,
        }));
        void extractMemoriesFromServer({
          messages: excerpt,
          existingMemories: memories.slice(0, 40).map((m) => ({
            category: m.category,
            content: m.content,
          })),
        })
          .then(async ({ memories: extracted }) => {
            if (!extracted || extracted.length === 0) return;
            const added: MemoryItem[] = [];
            for (const item of extracted) {
              const dup = memories.some(
                (m) => m.content.toLowerCase().trim() === item.content.toLowerCase().trim()
              );
              if (dup) continue;
              const created = await addMemory(user.uid, item.category, item.content, sendDate);
              added.push(created);
            }
            if (added.length > 0) {
              setMemories((prev) => [...added, ...prev]);
            }
          })
          .catch(() => {});
      }

      return { saved: true, replied: true };
    } catch (err) {
      console.error('AI reply error:', err);
      const isQuota = err instanceof ApiError && Boolean(err.quotaExhausted);
      setQuotaNotice(isQuota);
      if (isQuota) {
        const waitMs = Math.max(5 * 60 * 1000, ((err as ApiError).retryAfterSec || 900) * 1000);
        quotaPausedUntilRef.current = Date.now() + waitMs;
      }
      setChatError(
        err instanceof Error
          ? err.message
          : 'Could not get a reply from Agnus. Your message is saved safely.'
      );
      return { saved: true, replied: false, quotaExhausted: isQuota };
    }
  };

  const handleSendMessage = async (text: string): Promise<SendMessageResult> => {
    if (!user || !profile || inFlightSendRef.current) {
      return { saved: false, replied: false };
    }
    if (!isOnline) {
      setChatError('You are offline. Reconnect to send messages.');
      return { saved: false, replied: false };
    }

    inFlightSendRef.current = true;
    const sendDate = getTodayInTimezone(profile.timezone || 'Asia/Kolkata');
    if (sendDate !== todayDate) {
      setTodayDate(sendDate);
    }
    setActiveChatDate(sendDate);
    setChatError(null);
    setQuotaNotice(false);
    setIsSending(true);

    const currentMsgs =
      activeChatDate === sendDate ? messages : await loadMessagesForDate(user.uid, sendDate, 200);
    const clientMsgId = makeUniqueId('u');

    let savedUserResult: { message: ChatMessage; newCount: number; alreadyExisted: boolean };
    try {
      savedUserResult = await appendChatMessage(user.uid, sendDate, 'user', text, clientMsgId);
    } catch (err) {
      console.error('Save message error:', err);
      setChatError('Could not save your message right now. Please check your connection and retry.');
      setIsSending(false);
      inFlightSendRef.current = false;
      return { saved: false, replied: false };
    }

    const updatedMsgs = currentMsgs.some((m) => m.id === savedUserResult.message.id)
      ? currentMsgs
      : [...currentMsgs, savedUserResult.message];
    setMessages(updatedMsgs);
    setConversationDays((prev) => {
      const existing = prev.find((d) => d.date === sendDate);
      const updatedSummary: ConversationDay = {
        ownerId: user.uid,
        date: sendDate,
        messageCount: savedUserResult.newCount,
        hasJournal: existing?.hasJournal ?? false,
        journalStatus: existing?.journalStatus ?? 'none',
        lastMessagePreview: text.slice(0, 200),
        lastMessageAtMs: savedUserResult.message.timestampMs,
      };
      return existing
        ? prev.map((d) => (d.date === sendDate ? updatedSummary : d))
        : [updatedSummary, ...prev];
    });

    try {
      return await requestAgnusReply(sendDate, savedUserResult.message, updatedMsgs);
    } finally {
      setIsSending(false);
      inFlightSendRef.current = false;
    }
  };

  const handleRetryPendingReply = async (): Promise<SendMessageResult> => {
    if (!user || !profile || inFlightSendRef.current) {
      return { saved: true, replied: false };
    }
    if (!isOnline) {
      setChatError('You are offline. Reconnect to retry.');
      return { saved: true, replied: false };
    }
    const lastMsg = messages.length > 0 ? messages[messages.length - 1] : null;
    if (!lastMsg || lastMsg.sender !== 'user') {
      return { saved: true, replied: false };
    }

    inFlightSendRef.current = true;
    setChatError(null);
    setQuotaNotice(false);
    setIsSending(true);
    try {
      return await requestAgnusReply(activeChatDate, lastMsg, messages, true);
    } finally {
      setIsSending(false);
      inFlightSendRef.current = false;
    }
  };

  const handleUpdatePreferences = async (
    updates: Partial<{
      preferredName: string;
      nickname: string;
      communicationStyle: CommunicationStyle;
      aiIntensity: AiIntensity;
      timezone: string;
      accentColor: AccentColor;
      model: AgnusModel;
    }>
  ) => {
    if (!user || !profile) return;
    await updateUserPreferences(user.uid, updates);
    setProfile((prev) => (prev ? { ...prev, ...updates } : prev));
  };

  const handleAddMemory = async (category: MemoryCategory, content: string, sourceDate: string) => {
    if (!user) return;
    const item = await addMemory(user.uid, category, content, sourceDate);
    setMemories((prev) => [item, ...prev]);
  };

  const handleUpdateMemory = async (id: string, category: MemoryCategory, content: string) => {
    if (!user) return;
    await updateMemoryItem(user.uid, id, category, content);
    setMemories((prev) => prev.map((m) => (m.id === id ? { ...m, category, content } : m)));
  };

  const handleDeleteMemory = async (id: string) => {
    if (!user) return;
    await deleteMemoryItem(user.uid, id);
    setMemories((prev) => prev.filter((m) => m.id !== id));
  };

  const handleClearMemories = async () => {
    if (!user) return;
    await clearAllMemories(user.uid);
    setMemories([]);
  };

  const handleAddHabit = async (name: string, type: HabitType, notes: string) => {
    if (!user) return;
    const h = await addHabit(user.uid, name, type, notes);
    setHabits((prev) => [h, ...prev]);
  };

  const handleUpdateHabit = async (
    id: string,
    updates: { name: string; type: HabitType; notes: string; status: HabitStatus }
  ) => {
    if (!user) return;
    await updateHabitItem(user.uid, id, updates);
    setHabits((prev) => prev.map((h) => (h.id === id ? { ...h, ...updates } : h)));
  };

  const handleDeleteHabit = async (id: string) => {
    if (!user) return;
    await deleteHabitItem(user.uid, id);
    setHabits((prev) => prev.filter((h) => h.id !== id));
  };

  const handleDeleteAccount = async () => {
    if (!user) return;
    await deleteAllUserData(user.uid);
    await reauthenticateAndDeleteAuthUser();
  };

  const navItems = useMemo(
    () => [
      { id: 'chat' as NavTab, label: 'Chat', icon: MessageCircle },
      { id: 'calendar' as NavTab, label: 'Calendar', icon: CalendarDays },
      { id: 'settings' as NavTab, label: 'Settings', icon: Settings },
    ],
    []
  );

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-black">
        <AgnusMark size={40} className="opacity-80" />
      </div>
    );
  }

  if (!user) {
    return <AuthGate />;
  }

  if (loadingWorkspace || !profile) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-black text-zinc-500">
        <AgnusMark size={38} className="mb-4 opacity-90" />
        <p className="text-xs">Opening your private space…</p>
      </div>
    );
  }

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-black text-white">
      {/* Desktop Compact Sidebar */}
      <aside className="hidden w-[228px] shrink-0 flex-col justify-between border-r border-white/[0.08] bg-[#0a0a0a] px-4 py-6 lg:flex">
        <div>
          <div className="flex items-center gap-2.5 px-2.5">
            <AgnusMark size={26} />
            <span className="text-base font-semibold tracking-tight text-white">Agnus</span>
          </div>

          <nav className="mt-8 space-y-1" aria-label="Primary navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 text-sm font-medium transition ${
                    active
                      ? 'bg-[#181818] text-white'
                      : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                  }`}
                >
                  <Icon
                    className="h-[18px] w-[18px] shrink-0"
                    style={active ? { color: 'var(--agnus-accent)' } : undefined}
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-4">
          <PWAInstallButton variant="compact" />
          <div className="flex items-center gap-2.5 border-t border-white/[0.08] px-2 pt-4">
            {profile.photoURL ? (
              <img
                src={profile.photoURL}
                alt={profile.displayName}
                referrerPolicy="no-referrer"
                className="h-8 w-8 shrink-0 rounded-full object-cover"
              />
            ) : (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#1f1f1f] text-xs font-medium text-white">
                {(profile.preferredName || profile.displayName || 'A').charAt(0).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-zinc-200">
                {profile.preferredName || profile.displayName}
              </p>
              <p className="truncate text-[11px] text-zinc-500">
                {isOnline ? profile.timezone : 'Offline'}
              </p>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1">
          {activeTab === 'chat' && (
            <ChatView
              uid={user.uid}
              todayDate={todayDate}
              activeDate={activeChatDate}
              onSelectDate={setActiveChatDate}
              timezone={profile.timezone}
              preferredName={profile.nickname || profile.preferredName}
              messages={messages}
              conversationDays={conversationDays}
              loadingMessages={loadingMessages}
              isSending={isSending}
              errorMessage={chatError}
              quotaNotice={quotaNotice}
              onDismissError={() => {
                setChatError(null);
                setQuotaNotice(false);
              }}
              onSendMessage={handleSendMessage}
              onRetryPendingReply={handleRetryPendingReply}
              isOnline={isOnline}
            />
          )}

          {activeTab === 'calendar' && (
            <CalendarView
              todayDate={todayDate}
              conversationDays={conversationDays}
              journals={journals}
              onOpenConversation={(date) => {
                setActiveChatDate(date);
                setActiveTab('chat');
              }}
              onEnsureJournalLoaded={handleEnsureJournalLoaded}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              profile={profile}
              todayDate={todayDate}
              memories={memories}
              habits={habits}
              onUpdatePreferences={handleUpdatePreferences}
              onAddMemory={handleAddMemory}
              onUpdateMemory={handleUpdateMemory}
              onDeleteMemory={handleDeleteMemory}
              onClearMemories={handleClearMemories}
              onAddHabit={handleAddHabit}
              onUpdateHabit={handleUpdateHabit}
              onDeleteHabit={handleDeleteHabit}
              onSignOut={signOutAccount}
              onDeleteAccount={handleDeleteAccount}
            />
          )}
        </div>

        {/* Mobile Bottom Navigation Bar (Exactly 3 destinations) */}
        <nav
          className="shrink-0 border-t border-white/[0.08] bg-[#0a0a0a]/95 pb-safe backdrop-blur-md lg:hidden"
          aria-label="Primary navigation"
        >
          <div className="grid h-[62px] grid-cols-3 items-center">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className="flex min-h-[44px] flex-col items-center justify-center gap-1 transition active:scale-95"
                  aria-current={active ? 'page' : undefined}
                >
                  <Icon
                    className="h-[21px] w-[21px]"
                    strokeWidth={active ? 2.1 : 1.7}
                    style={{ color: active ? 'var(--agnus-accent)' : '#71717A' }}
                  />
                  <span
                    className="text-[11px] font-medium tracking-tight"
                    style={{ color: active ? '#FFFFFF' : '#71717A' }}
                  >
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AgnusShell />
    </ErrorBoundary>
  );
}
