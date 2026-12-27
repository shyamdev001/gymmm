import type { PlanSection, PlanType } from './planApi';

/**
 * Turn a plain-text diet / workout (a .txt file, or text copied from WhatsApp / Word)
 * into editable sections. Rules, kept simple so trainers can predict them:
 *  - A heading line starts a new section: it ends with ":" or starts with a known meal /
 *    day word (Breakfast, Lunch, Day 1, Monday…). A time on that line ("8:30 AM") is kept.
 *  - Other lines become items (bullets, "-", "*", "1." prefixes are removed).
 *  - "Note: …" lines become the section's note.
 *  - Lines before the first heading become general notes.
 */
const MEAL_WORDS =
  /^(early\s*morning|morning|wake\s*up|breakfast|brunch|mid[\s-]*morning|pre[\s-]*workout|post[\s-]*workout|lunch|afternoon|evening|evening\s*snack|snacks?|dinner|supper|bed\s*time|before\s*bed|night)\b/i;
const DAY_WORDS = /^(day\s*\d+|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)\b/i;
const TIME_RE = /\b(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm|AM|PM|a\.m\.|p\.m\.))|\b(\d{1,2}[:.]\d{2})\b/;
const BULLET_RE = /^\s*(?:[-*•●▪◦>]+|\d+[.)]|[a-z][.)])\s+/i;

export interface ParsedPlan {
  sections: PlanSection[];
  notes: string;
}

export const parsePlanText = (text: string, type: PlanType): ParsedPlan => {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/\t/g, ' ').trim());
  const sections: PlanSection[] = [];
  const general: string[] = [];
  let current: PlanSection | null = null;

  const isHeading = (line: string) => {
    let plain = line.replace(BULLET_RE, '').replace(/[*_#]+/g, '').trim();
    // "Breakfast: 2 boiled eggs + 1 brown bread": judge only the part before the colon
    const label = plain.match(/^([^:]{2,40}?)\s*:(?!\d)\s*\S/);
    if (label) plain = label[1];
    if (plain.length > 70) return false;
    if (/:\s*$/.test(plain) && plain.split(/\s+/).length <= 8) return true;
    const words = type === 'workout' ? DAY_WORDS : MEAL_WORDS;
    // "Breakfast (8 AM)" / "Lunch - 1:30 PM" / "Day 1 – Chest"; not "breakfast cereal is fine"
    return words.test(plain) && plain.split(/\s+/).length <= 7;
  };

  for (const raw of lines) {
    if (!raw) continue;
    if (isHeading(raw)) {
      let head = raw.replace(BULLET_RE, '').replace(/[*_#]+/g, '').trim();
      // Split "Breakfast: 2 eggs" into heading + first item. The colon must not be part of
      // a time ("8:30"), so look for a ':' that is not between two digits.
      let firstItem = '';
      const m = head.match(/^(.*?[^\d\s]|.*?\d[^\d:]*?)\s*:(?!\d)\s*(.*)$/);
      if (m) {
        head = m[1].trim();
        firstItem = m[2].trim();
      }
      let time = '';
      const t = head.match(TIME_RE);
      if (t) {
        time = t[0].trim().toUpperCase().replace(/A\.M\./, 'AM').replace(/P\.M\./, 'PM').replace(/\s+/g, ' ');
        head = head.replace(t[0], ' ');
      }
      const title = head
        .replace(/[([]\s*[)\]]/g, ' ')        // empty brackets left by the time
        .replace(/\s*[-–—|@,]+\s*$/, '')       // trailing separators
        .replace(/^\s*[-–—|@,]+\s*/, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
      current = { title: title || (type === 'diet' ? 'Meal' : 'Day'), time, items: [], notes: '' };
      // Workout "Day 2: Back" → title "Day 2 · Back" (a short label, not an exercise)
      if (firstItem && type === 'workout' && DAY_WORDS.test(current.title) && firstItem.split(/\s+/).length <= 3 && !/\d/.test(firstItem)) {
        current.title = `${current.title} · ${firstItem}`;
        firstItem = '';
      }
      if (firstItem) current.items.push(firstItem.slice(0, 300));
      sections.push(current);
      continue;
    }
    const line = raw.replace(BULLET_RE, '').trim();
    if (!line) continue;
    const note = line.match(/^(note|notes|tip|nb)\s*[:-]\s*(.+)$/i);
    if (current) {
      if (note) current.notes = [current.notes, note[2]].filter(Boolean).join(' ').slice(0, 500);
      else current.items.push(line.slice(0, 300));
    } else {
      general.push(note ? note[2] : line);
    }
  }

  // No headings found: keep everything as one section so nothing is lost
  if (sections.length === 0 && general.length > 0) {
    return {
      sections: [{ title: type === 'diet' ? 'Daily diet' : 'Workout', time: '', items: general.slice(0, 30).map((g) => g.slice(0, 300)), notes: '' }],
      notes: '',
    };
  }
  return {
    sections: sections.slice(0, 15).map((s) => ({ ...s, items: s.items.length ? s.items.slice(0, 30) : [''] })),
    notes: general.join('\n').slice(0, 1500),
  };
};
