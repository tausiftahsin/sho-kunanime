import React from 'react';
import { AnimeItem } from '../types/anime';

export interface AnimeCategoryOption {
  name: string;
  kind: 'genre' | 'type';
  value: string;
  keywords: string[];
}

export const ALL_ANIME_CATEGORIES: AnimeCategoryOption[] = [
  { name: 'Action', kind: 'genre', value: 'Action', keywords: ['fight', 'fighting', 'battle', 'combat', 'shonen'] },
  { name: 'Action & Adventure', kind: 'genre', value: 'Action & Adventure', keywords: ['journey', 'quest'] },
  { name: 'Adventure', kind: 'genre', value: 'Adventure', keywords: ['travel', 'explore', 'quest', 'world'] },
  { name: 'Comedy', kind: 'genre', value: 'Comedy', keywords: ['funny', 'humor', 'laugh', 'gag', 'hilarious'] },
  { name: 'Drama', kind: 'genre', value: 'Drama', keywords: ['emotional', 'sad', 'serious', 'story'] },
  { name: 'Fantasy', kind: 'genre', value: 'Fantasy', keywords: ['magic', 'dragon', 'kingdom', 'sword', 'wizard'] },
  { name: 'Isekai', kind: 'genre', value: 'Isekai', keywords: ['another world', 'reincarnation', 'reborn', 'portal'] },
  { name: 'Romance', kind: 'genre', value: 'Romance', keywords: ['love', 'couple', 'dating', 'crush', 'heart'] },
  { name: 'Sci-Fi', kind: 'genre', value: 'Sci-Fi', keywords: ['science', 'future', 'cyber', 'robot', 'space', 'tech'] },
  { name: 'Sci-Fi & Fantasy', kind: 'genre', value: 'Sci-Fi & Fantasy', keywords: ['science', 'magic'] },
  { name: 'Slice of Life', kind: 'genre', value: 'Slice of Life', keywords: ['chill', 'daily', 'relaxing', 'wholesome'] },
  { name: 'Supernatural', kind: 'genre', value: 'Supernatural', keywords: ['spirit', 'ghost', 'curse', 'yokai', 'power'] },
  { name: 'Mystery', kind: 'genre', value: 'Mystery', keywords: ['detective', 'crime', 'clue', 'solve'] },
  { name: 'Thriller', kind: 'genre', value: 'Thriller', keywords: ['intense', 'dark', 'suspense'] },
  { name: 'Horror', kind: 'genre', value: 'Horror', keywords: ['scary', 'ghost', 'monster', 'gore', 'creepy'] },
  { name: 'Sports', kind: 'genre', value: 'Sports', keywords: ['football', 'soccer', 'basketball', 'volleyball', 'tennis', 'baseball', 'running'] },
  { name: 'Historical', kind: 'genre', value: 'Historical', keywords: ['history', 'samurai', 'ancient', 'edo', 'war'] },
  { name: 'Psychological', kind: 'genre', value: 'Psychological', keywords: ['mind', 'brain', 'mental', 'smart'] },
  { name: 'Mecha', kind: 'genre', value: 'Mecha', keywords: ['robot', 'gundam', 'mech', 'giant'] },
  { name: 'Shounen', kind: 'genre', value: 'Shounen', keywords: ['shonen', 'boy', 'power'] },
  { name: 'Seinen', kind: 'genre', value: 'Seinen', keywords: ['mature', 'adult'] },
  { name: 'Shoujo', kind: 'genre', value: 'Shoujo', keywords: ['girl', 'romance'] },
  { name: 'Josei', kind: 'genre', value: 'Josei', keywords: ['women', 'adult romance'] },
  { name: 'School', kind: 'genre', value: 'School', keywords: ['high school', 'academy', 'student', 'class'] },
  { name: 'Magic', kind: 'genre', value: 'Magic', keywords: ['wizard', 'witch', 'spell', 'mage'] },
  { name: 'Martial Arts', kind: 'genre', value: 'Martial Arts', keywords: ['kung fu', 'karate', 'fight', 'dojo'] },
  { name: 'Demons', kind: 'genre', value: 'Demons', keywords: ['devil', 'demon', 'slayer'] },
  { name: 'Vampire', kind: 'genre', value: 'Vampire', keywords: ['blood', 'dracula'] },
  { name: 'Military', kind: 'genre', value: 'Military', keywords: ['army', 'soldier', 'war'] },
  { name: 'Music', kind: 'genre', value: 'Music', keywords: ['band', 'idol', 'song', 'sing'] },
  { name: 'Game', kind: 'genre', value: 'Game', keywords: ['gaming', 'esports', 'vr', 'mmorpg', 'card'] },
  { name: 'Harem', kind: 'genre', value: 'Harem', keywords: ['girls', 'romance'] },
  { name: 'Ecchi', kind: 'genre', value: 'Ecchi', keywords: ['fanservice'] },
  { name: 'Super Power', kind: 'genre', value: 'Super Power', keywords: ['hero', 'ability', 'superhero', 'quirk'] },
  { name: 'Suspense', kind: 'genre', value: 'Suspense', keywords: ['mystery', 'tension'] },
  { name: 'Samurai', kind: 'genre', value: 'Samurai', keywords: ['katana', 'sword', 'edo'] },
  { name: 'Space', kind: 'genre', value: 'Space', keywords: ['galaxy', 'star', 'planet', 'sci-fi'] },
  { name: 'Parody', kind: 'genre', value: 'Parody', keywords: ['satire', 'comedy'] },
  { name: 'Police', kind: 'genre', value: 'Police', keywords: ['cop', 'detective', 'investigator'] },
  { name: 'Gourmet', kind: 'genre', value: 'Gourmet', keywords: ['food', 'cooking', 'chef', 'kitchen'] },
  { name: 'Mahou Shoujo', kind: 'genre', value: 'Mahou Shoujo', keywords: ['magical girl'] },
  { name: 'Award Winning', kind: 'genre', value: 'Award Winning', keywords: ['best', 'masterpiece'] },
  { name: 'Kids', kind: 'genre', value: 'Kids', keywords: ['family', 'child'] },
  { name: 'Cars', kind: 'genre', value: 'Cars', keywords: ['racing', 'drift', 'car'] },
  { name: 'Dementia', kind: 'genre', value: 'Dementia', keywords: ['trippy', 'surreal'] },
  { name: 'Boys Love', kind: 'genre', value: 'Boys Love', keywords: ['bl'] },
  { name: 'Girls Love', kind: 'genre', value: 'Girls Love', keywords: ['gl', 'yuri'] },
  { name: 'Shounen Ai', kind: 'genre', value: 'Shounen Ai', keywords: ['bl'] },
  { name: 'Shoujo Ai', kind: 'genre', value: 'Shoujo Ai', keywords: ['gl'] },
  { name: 'TV Series', kind: 'type', value: 'TV', keywords: ['tv', 'series', 'episodes'] },
  { name: 'Movie', kind: 'type', value: 'Movie', keywords: ['film', 'cinema', 'movie'] },
  { name: 'OVA', kind: 'type', value: 'OVA', keywords: ['ova'] },
  { name: 'ONA', kind: 'type', value: 'ONA', keywords: ['ona', 'web'] },
  { name: 'Special', kind: 'type', value: 'Special', keywords: ['special', 'extra'] },
];

export function extractSearchTokens(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/[^\w\s-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

/**
 * Matches typed words directly against anime genres and types in real time (0ms).
 */
export function matchCategoriesForQuery(query: string): AnimeCategoryOption[] {
  const tokens = extractSearchTokens(query);
  if (tokens.length === 0) return [];

  const scored: Array<{ cat: AnimeCategoryOption; score: number }> = [];

  for (const cat of ALL_ANIME_CATEGORIES) {
    const nameLower = cat.name.toLowerCase();
    const valLower = cat.value.toLowerCase();
    const searchable = `${nameLower} ${valLower} ${cat.keywords.join(' ')}`;

    let score = 0;
    const fullQ = tokens.join(' ');
    if (nameLower === fullQ || valLower === fullQ) {
      score += 1000;
    } else if (nameLower.startsWith(fullQ) || valLower.startsWith(fullQ)) {
      score += 700;
    }

    let matchedTokenCount = 0;
    for (const tok of tokens) {
      if (nameLower === tok || valLower === tok) {
        score += 400;
        matchedTokenCount++;
      } else if (nameLower.startsWith(tok) || nameLower.split(/[\s&-]+/).some((w) => w.startsWith(tok))) {
        score += 220;
        matchedTokenCount++;
      } else if (nameLower.includes(tok)) {
        score += 130;
        matchedTokenCount++;
      } else if (searchable.includes(tok)) {
        score += 70;
        matchedTokenCount++;
      }
    }

    if (matchedTokenCount > 0 && (tokens.length === 1 || matchedTokenCount === tokens.length || score >= 200)) {
      scored.push({ cat, score });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || a.cat.name.localeCompare(b.cat.name))
    .map((entry) => entry.cat)
    .slice(0, 10);
}

/**
 * Computes exact word & category relevance score for client-side instant filtering & sorting.
 */
export function scoreAnimeMatch(item: AnimeItem, query: string): number {
  const tokens = extractSearchTokens(query);
  if (tokens.length === 0) return 0;

  const title = (item.title || '').toLowerCase();
  const alt = (item.alternative || '').toLowerCase();
  const genres = (item.terms_by_type?.genre || []).join(' ').toLowerCase();
  const types = (item.terms_by_type?.type || []).join(' ').toLowerCase();
  const combined = `${title} ${alt} ${genres} ${types}`;

  const titleWords = title.replace(/[^\w\s-]/g, ' ').split(/\s+/).filter(Boolean);
  const altWords = alt.replace(/[^\w\s-]/g, ' ').split(/\s+/).filter(Boolean);
  const fullQ = tokens.join(' ');

  if (title === fullQ) return 2000;
  if (alt === fullQ) return 1900;
  if (title.startsWith(fullQ)) return 1600;

  let score = 0;
  let allMatch = true;

  for (const tok of tokens) {
    if (titleWords.includes(tok)) {
      score += 500;
    } else if (altWords.includes(tok)) {
      score += 420;
    } else if (titleWords.some((w) => w.startsWith(tok))) {
      score += 320;
    } else if (altWords.some((w) => w.startsWith(tok))) {
      score += 260;
    } else if (genres.includes(tok) || types.includes(tok)) {
      score += 220;
    } else if (combined.includes(tok)) {
      score += 120;
    } else {
      allMatch = false;
    }
  }

  if (allMatch) score += 300;
  return score;
}

/**
 * Highlights every matched word from the search query in crisp blue.
 */
export const HighlightMatch: React.FC<{ text: string; query?: string }> = ({ text, query }) => {
  if (!query || !query.trim() || !text) {
    return <>{text}</>;
  }

  const tokens = Array.from(new Set(extractSearchTokens(query)))
    .filter((t) => t.length >= 1)
    .sort((a, b) => b.length - a.length);

  if (tokens.length === 0) {
    return <>{text}</>;
  }

  const escaped = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = text.split(regex);

  return (
    <>
      {parts.map((part, idx) => {
        const isMatch = tokens.some((tok) => part.toLowerCase() === tok);
        if (!isMatch) return <React.Fragment key={idx}>{part}</React.Fragment>;
        return (
          <mark
            key={idx}
            className="bg-sky-500/20 text-sky-400 font-bold px-0.5 rounded-sm"
          >
            {part}
          </mark>
        );
      })}
    </>
  );
};
