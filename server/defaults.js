import { randomUUID } from 'node:crypto';

export const CATEGORIES = ['פרטים אישיים', 'תחביבים', 'זיכרונות, חברים וסיפורים'];
const generic = ['תשובה א׳', 'תשובה ב׳', 'תשובה ג׳', 'תשובה ד׳'];
const yesNo = ['כן, ברור', 'בדרך כלל כן', 'בדרך כלל לא', 'ממש לא'];

const SEED = [
  [0, 'בן כמה שי?'], [0, 'מה החלום הגדול של שי?'], [0, 'מה שי רוצה לעשות בעתיד?'],
  [0, 'מה הדבר שהכי חשוב לשי?'], [0, 'מה המטרה של שי בתחום יצירת התוכן?'],
  [1, 'מה שי אוהב לעשות כשהוא לבד?'], [1, 'האם שי מעדיף ללכת למשחק כדורגל?', yesNo],
  [1, 'האם שי אוהב ללכת להופעות?', yesNo],
  [1, 'האם שי אוהב ללכת לסרט לבד או עם חברים?', ['לבד', 'עם חברים', 'גם וגם', 'לא אוהב סרטים בקולנוע']],
  [1, 'מה התחביב האהוב על שי?'], [1, 'באילו משחקי מחשב שי אוהב לשחק?'],
  [2, 'מה החוויה המצחיקה ביותר של שי?'], [2, 'מה הדבר הכי משוגע ששי עשה?'],
  [2, 'מי מהחברים מכיר את שי הכי הרבה זמן?'], [2, 'מהו אחד הרגעים הבלתי נשכחים של שי?'],
  [2, 'איזה סיפור חברים של שי תמיד זוכרים?'],
];

export function defaultState() {
  return {
    questions: SEED.map(([c, text, options]) => ({
      id: randomUUID(), category: CATEGORIES[c], text, options: [...(options || generic)],
      correct: null, time: 20, points: 10,
    })),
    friends: [],
    viewers: [],
    settings: {
      speedBonus: false, bonusMax: 5, friendsTimer: true,
      obs: { title: true, question: true, options: true, timer: true, leaderboard: true },
    },
    game: {
      open: false, friendsOpen: false, friendsRevealed: false, showLeaderboard: false,
      current: null, phase: 'idle', startedAt: 0, endsAt: 0, revealed: [],
    },
  };
}
