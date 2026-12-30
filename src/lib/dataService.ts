import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  LIMITS,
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
  type UserProfile,
} from '../types';

function clamp(val: string, max: number): string {
  return val.trim().slice(0, max);
}

export function makeUniqueId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now()}_${rand}`;
}

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const path = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data() as UserProfile;
      if (
        (user.displayName && user.displayName.slice(0, LIMITS.DISPLAY_NAME_MAX) !== data.displayName) ||
        (user.photoURL && user.photoURL.slice(0, LIMITS.PHOTO_URL_MAX) !== data.photoURL)
      ) {
        const updatedDisplayName = clamp(user.displayName || data.displayName, LIMITS.DISPLAY_NAME_MAX);
        const updatedPhotoURL = clamp(user.photoURL || data.photoURL, LIMITS.PHOTO_URL_MAX);
        await updateDoc(ref, {
          displayName: updatedDisplayName,
          photoURL: updatedPhotoURL,
          updatedAt: serverTimestamp(),
        });
        return { ...data, displayName: updatedDisplayName, photoURL: updatedPhotoURL };
      }
      return data;
    }

    const firstName = (user.displayName || '').split(' ')[0] || '';
    const profilePayload = {
      uid: user.uid,
      email: clamp(user.email || '', LIMITS.EMAIL_MAX),
      displayName: clamp(user.displayName || 'Account', LIMITS.DISPLAY_NAME_MAX),
      photoURL: clamp(user.photoURL || '', LIMITS.PHOTO_URL_MAX),
      preferredName: clamp(firstName, LIMITS.PREFERRED_NAME_MAX),
      nickname: '',
      communicationStyle: 'natural' as CommunicationStyle,
      aiIntensity: 'balanced' as AiIntensity,
      timezone: 'Asia/Kolkata',
      accentColor: 'gold' as AccentColor,
      model: 'gemini-3.5-flash-lite' as AgnusModel,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, profilePayload);
    return {
      ...profilePayload,
      createdAt: undefined,
      updatedAt: undefined,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateUserPreferences(
  uid: string,
  updates: Partial<{
    preferredName: string;
    nickname: string;
    communicationStyle: CommunicationStyle;
    aiIntensity: AiIntensity;
    timezone: string;
    accentColor: AccentColor;
    model: AgnusModel;
  }>
) {
  const path = `users/${uid}`;
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.preferredName !== undefined) {
      clean.preferredName = clamp(updates.preferredName, LIMITS.PREFERRED_NAME_MAX);
    }
    if (updates.nickname !== undefined) {
      clean.nickname = clamp(updates.nickname, LIMITS.NICKNAME_MAX);
    }
    if (updates.communicationStyle !== undefined) {
      clean.communicationStyle = updates.communicationStyle;
    }
    if (updates.aiIntensity !== undefined) {
      clean.aiIntensity = updates.aiIntensity;
    }
    if (updates.timezone !== undefined) {
      clean.timezone = clamp(updates.timezone || 'Asia/Kolkata', LIMITS.TIMEZONE_MAX);
    }
    if (updates.accentColor !== undefined) {
      clean.accentColor = updates.accentColor;
    }
    if (updates.model !== undefined) {
      clean.model = updates.model;
    }
    await updateDoc(doc(db, 'users', uid), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

/**
 * Loads lightweight conversation day summaries for calendar markers & pending journal checks.
 */
export async function loadConversationDays(uid: string): Promise<ConversationDay[]> {
  const path = `users/${uid}/conversations`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(366));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as ConversationDay)
      .sort((a, b) => b.date.localeCompare(a.date));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

/**
 * Loads messages for a specific calendar date (bounded to conserve Firestore read units).
 */
export async function loadMessagesForDate(
  uid: string,
  date: string,
  maxMessages = 200
): Promise<ChatMessage[]> {
  const path = `users/${uid}/conversations/${date}/messages`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      limit(Math.min(400, Math.max(10, maxMessages)))
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ChatMessage, 'id'>),
      }))
      .sort((a, b) => a.timestampMs - b.timestampMs);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

/**
 * Atomically appends a chat message inside a Firestore transaction:
 * - Prevents stale messageCount collisions across two simultaneous devices/tabs
 * - Prevents duplicate messages if the same explicitId is retried
 */
export async function appendChatMessage(
  uid: string,
  date: string,
  sender: 'user' | 'agnus',
  content: string,
  explicitId?: string
): Promise<{ message: ChatMessage; newCount: number; alreadyExisted: boolean }> {
  const trimmed = clamp(content, LIMITS.MESSAGE_MAX);
  const messageId = explicitId || makeUniqueId(sender === 'user' ? 'u' : 'a');
  const timestampMs = Date.now();
  const preview = clamp(trimmed.replace(/\s+/g, ' '), LIMITS.PREVIEW_MAX);
  const convRef = doc(db, 'users', uid, 'conversations', date);
  const msgRef = doc(db, 'users', uid, 'conversations', date, 'messages', messageId);

  try {
    return await runTransaction(db, async (tx) => {
      const [convSnap, msgSnap] = await Promise.all([tx.get(convRef), tx.get(msgRef)]);

      // Idempotent retry: never insert the same message twice
      if (msgSnap.exists()) {
        const existingData = msgSnap.data() as Omit<ChatMessage, 'id'>;
        const count = convSnap.exists() ? Number(convSnap.data().messageCount || 1) : 1;
        return {
          message: { id: messageId, ...existingData },
          newCount: count,
          alreadyExisted: true,
        };
      }

      const prevCount = convSnap.exists() ? Number(convSnap.data().messageCount || 0) : 0;
      const nextCount = Math.max(1, prevCount + 1);

      if (!convSnap.exists()) {
        tx.set(convRef, {
          ownerId: uid,
          date,
          messageCount: 1,
          hasJournal: false,
          journalStatus: 'none',
          lastMessagePreview: preview,
          lastMessageAtMs: timestampMs,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(convRef, {
          messageCount: nextCount,
          lastMessagePreview: preview,
          lastMessageAtMs: timestampMs,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(msgRef, {
        ownerId: uid,
        date,
        sender,
        content: trimmed,
        timestampMs,
        createdAt: serverTimestamp(),
      });

      return {
        message: {
          id: messageId,
          ownerId: uid,
          date,
          sender,
          content: trimmed,
          timestampMs,
        },
        newCount: nextCount,
        alreadyExisted: false,
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/conversations/${date}/messages/${messageId}`);
  }
}

/**
 * Loads recent completed journals (bounded to limit unnecessary full-history downloads).
 */
export async function loadJournalEntries(uid: string, maxDocs = 30): Promise<JournalEntry[]> {
  const path = `users/${uid}/journals`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(maxDocs));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as JournalEntry)
      .sort((a, b) => b.date.localeCompare(a.date));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function getJournalForDate(uid: string, date: string): Promise<JournalEntry | null> {
  const path = `users/${uid}/journals/${date}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'journals', date));
    return snap.exists() ? (snap.data() as JournalEntry) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

/**
 * Atomically acquires an idempotent journal generation lock via transaction.
 * Prevents two open browser tabs or devices from generating the same journal twice.
 * Also safely recovers stale 'generating' locks older than 5 minutes after a crash/refresh.
 */
export async function tryAcquireJournalLock(
  uid: string,
  date: string,
  staleMs = 5 * 60 * 1000
): Promise<'acquired' | 'already_completed' | 'locked' | 'no_messages'> {
  const convRef = doc(db, 'users', uid, 'conversations', date);
  const journalRef = doc(db, 'users', uid, 'journals', date);

  try {
    return await runTransaction(db, async (tx) => {
      const [convSnap, journalSnap] = await Promise.all([tx.get(convRef), tx.get(journalRef)]);
      if (journalSnap.exists()) {
        return 'already_completed';
      }
      if (!convSnap.exists()) {
        return 'no_messages';
      }
      const data = convSnap.data();
      if (Number(data.messageCount || 0) < 1) {
        return 'no_messages';
      }
      if (data.journalStatus === 'completed') {
        return 'already_completed';
      }
      if (data.journalStatus === 'generating') {
        const updated = data.updatedAt as Timestamp | undefined;
        const updatedMs = updated?.toMillis?.() ?? 0;
        if (updatedMs > 0 && Date.now() - updatedMs < staleMs) {
          return 'locked';
        }
        // Stale lock after crash/restart: safe to recover
      }
      tx.update(convRef, {
        journalStatus: 'generating',
        updatedAt: serverTimestamp(),
      });
      return 'acquired';
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/conversations/${date}`);
  }
}

export async function setConversationJournalStatus(
  uid: string,
  date: string,
  status: 'none' | 'generating' | 'failed'
) {
  const path = `users/${uid}/conversations/${date}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'conversations', date), {
      journalStatus: status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

/**
 * Atomically saves a completed journal inside a transaction, refusing to overwrite
 * if another device completed the journal first.
 */
export async function commitCompletedJournal(
  uid: string,
  date: string,
  journalData: Omit<JournalEntry, 'ownerId' | 'status' | 'createdAt'>
): Promise<JournalEntry> {
  const journalRef = doc(db, 'users', uid, 'journals', date);
  const convRef = doc(db, 'users', uid, 'conversations', date);
  const payload = {
    ownerId: uid,
    date: journalData.date,
    dayOfWeek: clamp(journalData.dayOfWeek, LIMITS.DAY_OF_WEEK_MAX),
    title: clamp(journalData.title || `Reflections on ${date}`, LIMITS.JOURNAL_TITLE_MAX),
    dayOverview: clamp(journalData.dayOverview, LIMITS.JOURNAL_SECTION_MAX),
    emotionalLandscape: clamp(journalData.emotionalLandscape, LIMITS.JOURNAL_SECTION_MAX),
    importantThoughts: clamp(journalData.importantThoughts, LIMITS.JOURNAL_SECTION_MAX),
    personalGrowth: clamp(journalData.personalGrowth, LIMITS.JOURNAL_SECTION_MAX),
    habitsAndDiscipline: clamp(journalData.habitsAndDiscipline, LIMITS.JOURNAL_SECTION_MAX),
    relationshipsAndSocial: clamp(journalData.relationshipsAndSocial, LIMITS.JOURNAL_SECTION_MAX),
    challengesToImprove: clamp(journalData.challengesToImprove, LIMITS.JOURNAL_SECTION_MAX),
    agnusReflection: clamp(journalData.agnusReflection, LIMITS.JOURNAL_REFLECTION_MAX),
    oneThingToRemember: clamp(journalData.oneThingToRemember, LIMITS.JOURNAL_REMEMBER_MAX),
    status: 'completed' as const,
    messageCount: Math.max(1, Math.floor(journalData.messageCount)),
    modelUsed: clamp(journalData.modelUsed || 'gemini-3.5-flash-lite', 64),
    generatedAtMs: journalData.generatedAtMs || Date.now(),
    createdAt: serverTimestamp(),
  };

  try {
    return await runTransaction(db, async (tx) => {
      const existing = await tx.get(journalRef);
      if (existing.exists()) {
        return existing.data() as JournalEntry;
      }
      tx.set(journalRef, payload);
      tx.update(convRef, {
        journalStatus: 'completed',
        hasJournal: true,
        updatedAt: serverTimestamp(),
      });
      return { ...payload, createdAt: undefined };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/journals/${date}`);
  }
}

export async function loadMemories(uid: string): Promise<MemoryItem[]> {
  const path = `users/${uid}/memories`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(60));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({
        id: d.id,
        ...(d.data() as Omit<MemoryItem, 'id'>),
      }))
      .sort((a, b) => {
        const ta = a.updatedAt?.toMillis?.() ?? 0;
        const tb = b.updatedAt?.toMillis?.() ?? 0;
        return tb - ta;
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function addMemory(
  uid: string,
  category: MemoryCategory,
  content: string,
  sourceDate: string
): Promise<MemoryItem> {
  const id = makeUniqueId('mem');
  const path = `users/${uid}/memories/${id}`;
  const cleanContent = clamp(content, LIMITS.MEMORY_CONTENT_MAX);
  try {
    await setDoc(doc(db, 'users', uid, 'memories', id), {
      ownerId: uid,
      category,
      content: cleanContent,
      sourceDate,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id, ownerId: uid, category, content: cleanContent, sourceDate };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateMemoryItem(
  uid: string,
  id: string,
  category: MemoryCategory,
  content: string
) {
  const path = `users/${uid}/memories/${id}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'memories', id), {
      category,
      content: clamp(content, LIMITS.MEMORY_CONTENT_MAX),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteMemoryItem(uid: string, id: string) {
  const path = `users/${uid}/memories/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'memories', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function clearAllMemories(uid: string) {
  const path = `users/${uid}/memories`;
  try {
    const snap = await getDocs(query(collection(db, path), where('ownerId', '==', uid), limit(200)));
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function loadHabits(uid: string): Promise<HabitItem[]> {
  const path = `users/${uid}/habits`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(40));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({
        id: d.id,
        ...(d.data() as Omit<HabitItem, 'id'>),
      }))
      .sort((a, b) => {
        const ta = a.updatedAt?.toMillis?.() ?? 0;
        const tb = b.updatedAt?.toMillis?.() ?? 0;
        return tb - ta;
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function addHabit(
  uid: string,
  name: string,
  type: HabitType,
  notes: string
): Promise<HabitItem> {
  const id = makeUniqueId('hab');
  const path = `users/${uid}/habits/${id}`;
  const cleanName = clamp(name, LIMITS.HABIT_NAME_MAX);
  const cleanNotes = clamp(notes, LIMITS.HABIT_NOTES_MAX);
  try {
    await setDoc(doc(db, 'users', uid, 'habits', id), {
      ownerId: uid,
      name: cleanName,
      type,
      notes: cleanNotes,
      status: 'active' as HabitStatus,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id, ownerId: uid, name: cleanName, type, notes: cleanNotes, status: 'active' };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateHabitItem(
  uid: string,
  id: string,
  updates: { name: string; type: HabitType; notes: string; status: HabitStatus }
) {
  const path = `users/${uid}/habits/${id}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'habits', id), {
      name: clamp(updates.name, LIMITS.HABIT_NAME_MAX),
      type: updates.type,
      notes: clamp(updates.notes, LIMITS.HABIT_NOTES_MAX),
      status: updates.status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteHabitItem(uid: string, id: string) {
  const path = `users/${uid}/habits/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'habits', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function deleteAllUserData(uid: string) {
  try {
    const convSnap = await getDocs(
      query(collection(db, `users/${uid}/conversations`), where('ownerId', '==', uid), limit(366))
    );
    for (const convDoc of convSnap.docs) {
      const msgSnap = await getDocs(
        query(
          collection(db, `users/${uid}/conversations/${convDoc.id}/messages`),
          where('ownerId', '==', uid),
          limit(400)
        )
      );
      if (!msgSnap.empty) {
        const b = writeBatch(db);
        msgSnap.docs.forEach((m) => b.delete(m.ref));
        await b.commit();
      }
      await deleteDoc(convDoc.ref);
    }

    const subCollections = ['journals', 'memories', 'habits'] as const;
    for (const sub of subCollections) {
      const snap = await getDocs(
        query(collection(db, `users/${uid}/${sub}`), where('ownerId', '==', uid), limit(400))
      );
      if (!snap.empty) {
        const b = writeBatch(db);
        snap.docs.forEach((d) => b.delete(d.ref));
        await b.commit();
      }
    }

    await deleteDoc(doc(db, 'users', uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${uid}`);
  }
}
