// Turn the text read from a restaurant bill photo into items, each with a
// guessed kind (veg / non-veg / drinks / soft), plus the grand total. Pure and
// tested; the OCR itself lives in ocr.ts. Bills vary a lot, so everything this
// returns is a suggestion the person reviews and edits.
import type { LineKind } from "./billSplit";

export interface ScannedItem {
  label: string;
  amount: number;
  kind: LineKind;
}

export interface ScanResult {
  items: ScannedItem[];
  /** Grand total / net payable, when the bill shows one. */
  total: number | null;
  /** Sum of the items found. */
  itemsTotal: number;
}

const WORDS: [LineKind, RegExp][] = [
  [
    "drinks",
    /\b(beer|pint|pitcher|tower|draught|draft|lager|ale|ipa|stout|hefeweizen|witbier|whisk(e)?y|scotch|bourbon|vodka|rum|gin|tequila|wine|sangria|champagne|prosecco|cocktail|martini|margarita|mojito|liit|long island|shots?|jager|breezer|bacardi|old monk|jack daniel|jameson|johnnie|glenfiddich|kingfisher|budweiser|heineken|corona|hoegaarden|bira|simba|toit|cider|negroni|daiquiri|whiskey sour|bloody mary|peg|\d+\s?ml)\b/i,
  ],
  [
    "soft",
    /\b(mocktail|virgin|soda|coke|pepsi|sprite|thums up|fanta|diet|water|mineral|juice|lime|lemonade|nimbu|iced tea|ice tea|tea|chai|coffee|cappuccino|latte|espresso|americano|cold coffee|shake|milkshake|smoothie|lassi|buttermilk|chaas|red bull|tonic|ginger ale|kombucha|aerated|cooler)\b/i,
  ],
  [
    "nonveg",
    /\b(chicken|chick|mutton|lamb|goat|keema|kheema|fish|prawns?|shrimp|crab|lobster|squid|calamari|seafood|egg|eggs|omelette|omelet|bacon|ham|pork|sausage|salami|pepperoni|beef|tenderloin|steak|meat|murg|murgh|gosht|tikka(?! paneer)|tandoori chicken|biryani chicken|kebab|kabab|seekh|wings|drumsticks?|nihari|tangdi|anda|pomfret|surmai|bangda|basa|salmon|tuna|duck|turkey|bbq chicken|chettinad|ghee roast)\b/i,
  ],
  [
    "veg",
    /\b(veg|vegetable|paneer|dal|daal|aloo|gobi|mushroom|corn|baby corn|palak|chana|chole|rajma|bhindi|kofta|malai|mattar|matar|jeera rice|rice|naan|roti|kulcha|paratha|parotta|chapati|pulao|dosa|idli|vada|uttapam|upma|poori|pav bhaji|salad|fries|french fries|wedges|nachos|pasta|pizza|margherita|garlic bread|bruschetta|hummus|falafel|tofu|soup|manchurian|noodles|hakka|fried rice|spring roll|momos|papad|raita|curd|dessert|ice cream|brownie|gulab|jamun|kulfi|cake|pastry|sundae|tiramisu|cheesecake)\b/i,
  ],
];

/** Best guess of what kind of thing a bill line is. Unknown → shared. */
export function guessKind(label: string): LineKind {
  const s = label.toLowerCase();
  if (/\b(mocktail|virgin|non[\s-]?alcoholic|zero proof)\b/.test(s)) return "soft";
  // "Veg" spelled out wins over meat words used in dish names ("veg seekh kebab").
  if (/\b(veg|vegetarian|paneer|soya)\b/.test(s) && !/\bnon[\s-]?veg\b/.test(s)) {
    if (WORDS[0][1].test(s)) return "drinks";
    return "veg";
  }
  if (/\bnon[\s-]?veg\b/.test(s)) return "nonveg";
  for (const [kind, re] of WORDS) if (re.test(s)) return kind;
  return "shared";
}

const SKIP =
  /\b(gstin|gst no|fssai|invoice|bill no|bill#|kot|table|tbl|cover|pax|steward|waiter|captain|server|cashier|date|time|phone|ph\.?|mob|tel|www\.|\.com|thank|visit again|address|road|bangalore|bengaluru|karnataka|pin\s?code|qty|quantity|rate|price|amount|item|description|particulars|hsn|sac)\b/i;
const TAX = /\b(c\.?gst|s\.?gst|i\.?gst|gst|vat|service charge|service tax|svc|s\.?c\.?|cess|round(ed)?\s*off|round\s*off|tip|discount|disc\.?|packing|delivery|surcharge|sub[\s-]?total|subtotal|total\s+qty|items?\s*:)\b/i;
const TOTAL = /\b(grand\s*total|net\s*(amount|payable|total)|total\s*(amount|payable|due|bill)|amount\s*(payable|due)|bill\s*(amount|total)|to\s*pay|payable|total)\b/i;

/** A money value at the end of a line: 1,234.50 / 1234 / 99.5 */
const MONEY = /(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*$/;

function money(s: string): number {
  return Number(s.replace(/,/g, ""));
}

export function parseBillText(text: string): ScanResult {
  const items: ScannedItem[] = [];
  const totals: number[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine
      .replace(/[|"“”'`~_]+/g, " ")
      .replace(/(rs\.?|inr|₹)\s*/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    if (line.length < 3) continue;
    const m = line.match(MONEY);
    if (!m) continue;
    const amount = money(m[1]);
    if (!(amount > 0) || amount > 500000) continue;
    const before = line.slice(0, m.index).trim();

    if (TOTAL.test(before) && !/sub[\s-]?total/i.test(before)) {
      totals.push(amount);
      continue;
    }
    if (TAX.test(before) || SKIP.test(before)) continue;

    // Drop trailing qty / rate columns: "Chicken Tikka 2 320.00" → "Chicken Tikka".
    const label = before
      .replace(/(\s+[x×@]?\s*\d+(?:[.,]\d+)?)+\s*$/i, "")
      .replace(/^\d+[.)]?\s+/, "")
      .replace(/[^a-z0-9&()'./+\- ]/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    const letters = label.replace(/[^a-z]/gi, "").length;
    if (letters < 3) continue;
    items.push({ label: label.slice(0, 60), amount, kind: guessKind(label) });
  }
  const itemsTotal = Math.round(items.reduce((s, i) => s + i.amount, 0) * 100) / 100;
  // The grand total is the largest "total" that isn't smaller than the items.
  const total = totals.length ? Math.max(...totals) : null;
  return { items, total: total !== null && total >= itemsTotal * 0.5 ? total : null, itemsTotal };
}
