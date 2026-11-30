// Synthetic dealer work orders for testing the reader. Each has the answer a
// careful person would type in. Replace or add to these with real work orders
// (names and prices blacked out) as they come in.
//
// `layout` picks how the form looks; `photo` renders it as a tilted phone
// photo instead of a clean PDF. `written_total` lets a form print a line
// total that doesn't match its sizes, the mistake the shop must catch.

export const FIXTURES = [
  {
    id: "first-team-softball",
    layout: "grid",
    photo: false,
    dealer: { name: "FIRST TEAM SPORTS CENTER", address: "200 Haywood Rd · Greenville, SC 29607", phone: "(864) 555-0142" },
    po: "FT-88301",
    rep: { name: "Dana Whitfield", email: "dana@example.com" },
    team: "Hillcrest High Softball",
    in_hands: "2026-12-18",
    in_hands_printed: "12/18/2026",
    rush: false,
    ship_to: "First Team Sports Center, 200 Haywood Rd, Greenville SC 29607",
    items: [
      { style: "PT-210", description: "Performance tee", color: "Navy", decoration: "Front: Hillcrest script 10 in, white vinyl", sizes: { YM: 2, YL: 4, S: 6, M: 8, L: 8, XL: 4, "2XL": 2 } },
      { style: "VS-40", description: "Visor", color: "Navy", decoration: "Front: H logo 3 in, white vinyl", sizes: { "One size": 18 } },
    ],
    notes: "Roster for names and numbers to follow by email.",
  },
  {
    id: "bakers-lacrosse-photo",
    layout: "inline",
    photo: true,
    dealer: { name: "Baker's Sporting Goods", address: "Jacksonville, FL", phone: "(904) 555-0177" },
    po: "BSG-21002",
    rep: { name: "Marcus Lee", email: "marcus@example.com" },
    team: "Bartram Trail Lacrosse",
    // No year printed: the next Jan 8 after "today" in the tests (2026-11-30)
    in_hands: "2027-01-08",
    in_hands_printed: "Jan 8",
    rush: false,
    ship_to: null,
    items: [
      { style: null, description: "Shooter shirt", color: "Kelly green", decoration: "Front: BT sticks logo, white DTF", sizes: { S: 6, M: 12, L: 14, XL: 10, "2XL": 8 }, written_total: 52 },
      { style: null, description: "Hoodie", color: "Charcoal", decoration: "Left chest: BT, white vinyl", sizes: { M: 4, L: 6, XL: 4 } },
    ],
    notes: null,
  },
  {
    id: "johnson-lambe-cheer-2pages",
    layout: "boxed",
    photo: false,
    pages: 2,
    dealer: { name: "Johnson-Lambe Co.", address: "Raleigh, NC 27604", phone: "(919) 555-0110" },
    po: "JL-5602",
    rep: { name: "Alexis Park", email: "alexis@example.com" },
    team: "Wakefield Cheer",
    in_hands: "2026-12-11",
    in_hands_printed: "12/11/26",
    rush: true,
    ship_to: "Wakefield High School, Attn: Coach Rivera, 2200 Wakefield Pines Dr, Raleigh NC 27614",
    items: [
      { style: "CT-12", description: "Cheer tank", color: "Black", decoration: "Front: Wakefield script, Vegas gold glitter vinyl", sizes: { YS: 4, YM: 6, YL: 6, S: 4, M: 2 } },
    ],
    roster: ["Avery 4", "Brooke 7", "Camila 9", "Dani 11", "Emma 12", "Grace 14"],
    notes: "Names on back, see roster on page 2.",
  },
  {
    id: "midwest-volleyball-photo",
    layout: "grid",
    photo: true,
    dealer: { name: "MIDWEST SPORTING GOODS", address: "Tulsa, OK 74145", phone: "(918) 555-0163" },
    po: "MSG-3420",
    rep: { name: "Cody Briggs", email: "cody@example.com" },
    team: "Jenks Volleyball",
    in_hands: "2026-12-21",
    in_hands_printed: "12/21/2026",
    rush: false,
    ship_to: "Midwest Sporting Goods, 8100 S Memorial Dr, Tulsa OK 74133",
    items: [
      { style: "WU-30", description: "Warm-up tee", color: "Royal", decoration: "Front: Jenks VB, white vinyl. Back: numbers", sizes: { S: 4, M: 6, L: 6, XL: 2 } },
      { style: "LS-22", description: "Long-sleeve tee", color: "White", decoration: "Sleeve: Jenks, royal vinyl", sizes: { S: 2, M: 4, L: 4, XL: 2 } },
    ],
    notes: null,
  },
];

export const total = (sizes) => Object.values(sizes).reduce((n, q) => n + q, 0);
