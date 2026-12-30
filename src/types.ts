import type { Timestamp } from 'firebase/firestore';

export type NavTab = 'chat' | 'calendar' | 'settings';

export type CommunicationStyle = 'natural' | 'concise' | 'reflective' | 'analytical';
export type AiIntensity = 'gentle' | 'balanced' | 'straightforward';
export type AccentColor = 'gold' | 'violet' | 'silver' | 'sage';
export type AgnusModel = 'gemini-helium' | 'gemini-3.5-flash-lite';
export type JournalStatus = 'none' | 'generating' | 'completed' | 'failed';
export type MemoryCategory =
  | 'personal'
  | 'goal'
  | 'pattern'
  | 'relationship'
  | 'habit_build'
  | 'habit_break'
  | 'challenge'
  | 'lesson';
export type HabitType = 'build' | 'break';
export type HabitStatus = 'active' | 'paused' | 'achieved';

export const LIMITS = {
  UID_MAX: 128,
  EMAIL_MAX: 320,
  DISPLAY_NAME_MAX: 120,
  PHOTO_URL_MAX: 1000,
  PREFERRED_NAME_MAX: 80,
  NICKNAME_MAX: 60,
  TIMEZONE_MAX: 64,
  PREVIEW_MAX: 200,
  MESSAGE_MAX: 16000,
  DAY_OF_WEEK_MAX: 20,
  JOURNAL_TITLE_MAX: 160,
  JOURNAL_SECTION_MAX: 4000,
  JOURNAL_REFLECTION_MAX: 3000,
  JOURNAL_REMEMBER_MAX: 600,
  MEMORY_CONTENT_MAX: 600,
  HABIT_NAME_MAX: 120,
  HABIT_NOTES_MAX: 500,
} as const;

export const DATE_ID_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  preferredName: string;
  nickname: string;
  communicationStyle: CommunicationStyle;
  aiIntensity: AiIntensity;
  timezone: string;
  accentColor: AccentColor;
  model: AgnusModel;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ConversationDay {
  ownerId: string;
  date: string;
  messageCount: number;
  hasJournal: boolean;
  journalStatus: JournalStatus;
  lastMessagePreview: string;
  lastMessageAtMs: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ChatMessage {
  id: string;
  ownerId: string;
  date: string;
  sender: 'user' | 'agnus';
  content: string;
  timestampMs: number;
  createdAt?: Timestamp;
}

export interface JournalEntry {
  ownerId: string;
  date: string;
  dayOfWeek: string;
  title: string;
  dayOverview: string;
  emotionalLandscape: string;
  importantThoughts: string;
  personalGrowth: string;
  habitsAndDiscipline: string;
  relationshipsAndSocial: string;
  challengesToImprove: string;
  agnusReflection: string;
  oneThingToRemember: string;
  status: 'completed';
  messageCount: number;
  modelUsed: string;
  generatedAtMs: number;
  createdAt?: Timestamp;
}

export interface MemoryItem {
  id: string;
  ownerId: string;
  category: MemoryCategory;
  content: string;
  sourceDate: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface HabitItem {
  id: string;
  ownerId: string;
  name: string;
  type: HabitType;
  notes: string;
  status: HabitStatus;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export const ACCENT_PALETTES: Record<
  AccentColor,
  { label: string; hex: string; softBg: string; mutedText: string }
> = {
  gold: {
    label: 'Warm Gold',
    hex: '#C9A96E',
    softBg: 'rgba(201, 169, 110, 0.14)',
    mutedText: '#DFC798',
  },
  violet: {
    label: 'Muted Violet',
    hex: '#9B8EC4',
    softBg: 'rgba(155, 142, 196, 0.14)',
    mutedText: '#BDB4DA',
  },
  silver: {
    label: 'Slate Silver',
    hex: '#A8B2C1',
    softBg: 'rgba(168, 178, 193, 0.14)',
    mutedText: '#C6CED9',
  },
  sage: {
    label: 'Quiet Sage',
    hex: '#8FA89B',
    softBg: 'rgba(143, 168, 155, 0.14)',
    mutedText: '#B2C5BB',
  },
};

export const MEMORY_CATEGORY_LABELS: Record<MemoryCategory, string> = {
  personal: 'Personal context',
  goal: 'Goal',
  pattern: 'Emotional pattern',
  relationship: 'Relationship',
  habit_build: 'Habit building',
  habit_break: 'Habit breaking',
  challenge: 'Challenge',
  lesson: 'Lesson learned',
};

export const TIMEZONE_OPTIONS = [
  'Asia/Kolkata',
  'UTC',
  'Asia/Dubai',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Paris',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Toronto',
  'Australia/Sydney',
  'Pacific/Auckland',
];
