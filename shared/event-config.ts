/**
 * AAGAAZ — single source of truth for event identity.
 *
 * Every piece of event copy the platform renders (site, invitation artwork,
 * email, ticket) reads from here. Organizers change the event by editing this
 * file (plus the environment switches in `.env`), not by hunting through
 * components.
 */

export type ThemeId = 'sakura' | 'midnight';

export interface ThemeDefinition {
  id: ThemeId;
  index: string;
  name: string;
  place: string;
  jp: string;
  jpReading: string;
  line: string;
  description: string;
  /** Editorial label used only where a student chooses a direction. */
  label: string;
  tagline: string;
  cta: string;
  art: {
    poster: string;
    wide: string;
    focal: string;
  };
}

export const EVENT = {
  name: 'AAGAAZ 2K26',
  romaji: 'Hajimari',
  jp: '始まり',
  tagline: 'THE BEGINNING',
  dateISO: '2026-12-14',
  /** Confirmed start time. No end time is confirmed, so none is printed. */
  time: '10:30 AM' as string | null,
  dateLabel: '14 DECEMBER 2026',
  dateShort: '14.12.2026',
  dateParts: { day: '14', month: '12', year: '2026' },
  timezone: 'Asia/Kolkata',
  venue: {
    hall: 'Engineering Seminar Hall',
    place: 'Sapkal Knowledge Hub',
    city: 'Nashik',
    region: 'Maharashtra, India',
    line: 'Sapkal Knowledge Hub, Nashik',
  },
  dressCode: [
    { label: 'Girls', value: 'Western' },
    { label: 'Boys', value: 'Blazer' },
  ],
  hosts: 'Organised by the second-year B.Pharm students',
  audience: 'First-year students',
  meaning: 'A beginning — a new chapter, a new journey.',
  /**
   * Compact programme preview for the invitation artwork. Titles only — no
   * performance times, slots, batches or organiser notes.
   */
  programme: [
    {
      title: 'A Traditional Welcome',
      detail: 'Saraswati Vandana and guest felicitation',
    },
    {
      title: "Freshers' Spotlight",
      detail: 'Dance, music and performances',
    },
    { title: 'Games & Interactive Challenges', detail: null },
    {
      title: 'Celebrations & Lunch',
      detail: 'Cake-cutting ceremony followed by lunch',
    },
  ] as const,
} as const;

export const THEMES: Record<ThemeId, ThemeDefinition> = {
  sakura: {
    id: 'sakura',
    index: '01',
    name: 'SAKURA',
    place: 'KYOTO',
    jp: '始まり',
    jpReading: 'Hajimari',
    label: 'First light',
    tagline: 'Where the morning begins.',
    cta: 'Enter this path',
    line: 'Kyoto, before the world wakes.',
    description:
      'Vermilion pillars, lantern light, and stone worn smooth by a thousand mornings. Petals drift. Nothing is in a hurry.',
    art: {
      poster: '/art/sakura-poster.jpg',
      wide: '/art/sakura-wide.jpg',
      focal: '50% 45%',
    },
  },
  midnight: {
    id: 'midnight',
    index: '02',
    name: 'MIDNIGHT RUN',
    place: 'TOKYO',
    jp: '始まり',
    jpReading: 'Hajimari',
    label: 'After hours',
    tagline: 'Some journeys begin after dark.',
    cta: 'Take the road',
    line: 'The mountain road, after midnight.',
    description:
      'Wet asphalt and red tail lights. A city breathing far below. The kind of night that makes you take the long way home.',
    art: {
      poster: '/art/midnight-poster.jpg',
      wide: '/art/midnight-wide.jpg',
      focal: '50% 55%',
    },
  },
};

export const THEME_ORDER: ThemeId[] = ['sakura', 'midnight'];

export function isThemeId(value: unknown): value is ThemeId {
  return value === 'sakura' || value === 'midnight';
}
