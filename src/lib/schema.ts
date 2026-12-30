// The questions of the assessment form. Keys are stable: saved files refer to them, so never rename or reuse a key.
export interface Q {
  k?: string; t?: string; s?: string; h?: string; o?: string[]; m?: 1; l?: 1; num?: 1; box?: 1; face?: 1
  type?: 'date' | 'datetime-local'; p?: string; v?: string
  flags?: 1; plan?: 1; end?: 1; i?: number
}
export type Field = Q & { k: string; t: string; i: number }
type X = Partial<Q>
type DX = X & { kind?: string[]; x?: string; a?: string[] }
export const YN = ['כן', 'לא']
const HAS = ['יש', 'אין'], T = ['T', 'כל הפנים']
const h = (t: string): Q => ({ h: t })
const yn = (k: string, t: string, x: X = {}): Q => ({ k, t, o: YN, ...x })
const sub = (p: string, v: string, k: string, t: string, x: X = {}): Q => ({ k, t, p, v, ...x })
const dx = (k: string, t: string, o?: string[], x: DX = {}): Q[] => {
  const v = o === HAS ? 'יש' : '*', r: Q[] = [{ k, t, o, m: x.m }]
  if (x.kind) r.push(sub(k, v, k + '_kind', 'סוג', { o: x.kind, m: 1 }))
  if (x.x) r.push(sub(k, v, k + '_x', x.x))
  r.push(sub(k, v, k + '_n', 'כמות'))
  if (x.a) r.push(sub(k, v, k + '_a', 'אזור', { o: x.a, m: 1 }))
  r.push(sub(k, v, k + '_r', x.a ? 'פירוט אזור' : 'אזור'))
  return r
}
export const SCHEMA = 1
export const STEPS: [string, Q[]][] = [
['פרטים ובריאות',[h("חלק א' – פרטים כלליים"),{k:'therapist',t:'שם מטפל/ת'},{k:'client',t:'שם מטופל/ת'},{k:'age',t:'גיל מטופל/ת',num:1},{k:'parent',t:'התקבל אישור הורה',box:1},{k:'date',t:'תאריך (אם נשאר ריק, יירשם יום השמירה)',s:'תאריך',type:'date'},
h('מצב בריאותי'),yn('heal','האם את/ה סובל/ת מהחלמה איטית של פצעים וצלקות בעור?'),yn('irrit','האם את/ה סובל/ת מגירוי בעור?'),yn('allergy','האם את/ה סובל/ת מאלרגיה?'),sub('allergy','כן','allergy_x','למה?'),
yn('preg','האם את בהריון?'),yn('birth','האם את לאחר לידה?'),yn('fert','האם את בטיפולי פוריות?'),
yn('diab','האם את/ה סובל/ת מסכרת?'),sub('diab','כן','diab_ok','האם הסכרת מאוזנת עם תרופות?',{o:YN}),
yn('heart','האם את/ה סובל/ת ממחלות לב?'),yn('pace','האם יש לך קוצב לב/מסתם לב מלאכותי?'),yn('bp','האם יש לך לחץ דם גבוה / נמוך?'),yn('thyroid','האם יש לך חוסר איזון של בלוטת התריס?'),
yn('viral','האם את/ה סובל/ת מ: הרפס / הפטיטיס / אפילפסיה / נשא/ית של H.I.V?'),sub('viral','כן','viral_x','פרט/י'),
yn('metal','האם יש מתכת בגופך?'),yn('teeth','האם יש לך בשיניים: כתרים / תותבות / שתלים?'),yn('other','האם את/ה סובל/ת ממחלה אחרת?'),sub('other','כן','other_x','פרט/י',{l:1})]],
['היסטוריה והרגלים',[h('היסטוריה רפואית ושימוש בתרופות ו/או תכשירים לעור'),yn('acne','האם סבלת מאקנה בעברך?'),yn('roac','האם את/ה משתמש/ת ברואקוטן?'),yn('roacp','האם השתמשת ברואקוטן בעבר?'),sub('roacp','כן','roacp_x','מתי?'),
yn('retin','האם את/ה משתמש/ת ברטין A?'),yn('rx','האם את/ה מורח/ת על העור תכשיר עם מרשם רפואי?'),sub('rx','כן','rx_x','איזה?'),yn('skin','האם היו לך מחלות עור בעבר?'),sub('skin','כן','skin_x','פרט/י',{l:1}),
yn('pill','האם את משתמשת בגלולות למניעת הריון?'),yn('inj','האם עשית הזרקות?'),sub('inj','כן','inj_w','מתי?'),sub('inj','כן','inj_k','סוג'),sub('inj','כן','inj_a','אזור'),{k:'prod',t:'באלו תכשירי טיפוח הנך משתמש/ת על בסיס יומיומי?',l:1},
h('הרגלים וסגנון חיים'),yn('smoke','עישון'),sub('smoke','כן','smoke_y','כמה שנים?',{num:1}),sub('smoke','כן','smoke_n',"מס' סיגריות ליום",{num:1}),{k:'sun',t:'רמת חשיפה לשמש עקב עיסוק, הרגלים ו/או תחביבים',l:1},{k:'notes',t:'הערות',l:1}]],
['דיאגנוזה',[h("חלק ב' – ממצאים בעת הסתכלות"),
...dx('dermo','דרמוגרף – טסט רגישות למגע',HAS),...dx('tone','גוון העור',['אחיד','לא אחיד']),...dx('color','צבע העור',['אדום','בהיר','כהה','צהבהב'],{m:1}),...dx('pores','נקבוביות',['סגורות','מעט פתוחות','פתוחות']),...dx('comed','קומדונים',HAS,{a:T}),...dx('wrink','קמטים',HAS,{kind:['מימיקה','גיל'],a:['עיניים','מצח','פה','צוואר','כל הפנים']}),
h('ממצאים בעזרת מישוש'),...dx('tonus','טונוס השריר',['תקין','בינוני','נמוך']),...dx('turgor','טורגור העור',['תקין','בינוני','ירוד']),...dx('thick','עובי העור',['דק','בינוני','עבה']),...dx('touch','מגע',['גס','מחוספס','מעט מחוספס','חלק']),
h('רישום נגעים בעור'),...dx('papul','פפולות',HAS,{a:T}),...dx('pust','פוסטולות',HAS,{a:T}),...dx('scar','צלקות',HAS,{x:'סוג'}),...dx('milia','מיליומים',HAS),...dx('pigm','פיגמנטציה',HAS,{x:'סוג'}),...dx('nevi','נבוסים',HAS,{x:'צבע'}),...dx('hyper','היפרמיה',HAS),...dx('telan','טלאנגיקטזיה/קופרוז',HAS),...dx('hair','שיעור יתר',HAS),...dx('les','נגעים אחרים (סוג)'),
h('דיאגנוזה'),{k:'type',t:'סוג העור (עד 2 אפשרויות)',o:['עור אקנתי','עור שמן','עור מעורב','עור יבש','עור רגיל'],m:1,face:1},{k:'state',t:'הערה (מצב עור)',l:1}]],
['תכנית טיפול',[{flags:1},h('טיפול'),{k:'goal',t:'מטרת הטיפול',l:1},{plan:1},{k:'home',t:'המלצות המשך טיפול בבית',l:1},{k:'nxt',t:'קביעת מועד לטיפול הבא',type:'datetime-local'}]],
['סיום',[{end:1}]]];

STEPS.forEach(([, qs], i) => qs.forEach(q => { q.i = i }))
export const FIELDS = STEPS.flatMap(s => s[1]).filter((q): q is Field => !!q.k)
export const BY: Record<string, Field> = Object.fromEntries(FIELDS.map(f => [f.k, f]))
/** Details of this visit, not carried over from the previous assessment. */
export const IDENTITY = ['therapist', 'client', 'age', 'parent', 'date']
export const isHealth = (f: Field) => f.i < 2 && !IDENTITY.includes(f.k)
export const PLAN_COLUMNS = [['a', 'פעולת הטיפול, כולל מכשור'], ['b', 'שם תכשיר (לא שם חברה)'], ['c', 'מרכיבים פעילים וייעודם']] as const
