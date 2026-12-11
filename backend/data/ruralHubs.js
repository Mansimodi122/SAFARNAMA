/* Curated rural & student transport hubs in Madhya Pradesh and nearby regions.
   Used for instant offline-safe autocomplete, nearest major bus-stand resolution,
   and first-time student guidance notes even before external API keys are added. */

export const RURAL_HUBS = [
  {
    name: "Indore",
    aliases: ["indore", "bhawarkuan indore", "vijay nagar indore", "sarwate bus stand", "indore junction"],
    district: "Indore",
    state: "Madhya Pradesh",
    type: "city_hub",
    lat: 22.7196,
    lng: 75.8577,
    busStand: "Sarwate / Gangwal / AICTSL Bus Stand, Indore",
    busStandLat: 22.7126,
    busStandLng: 75.8691,
    beginnerTip: "For Nimar/Khargone/Barwani buses go to Gangwal or Teen Imli; for Dewas/Ujjain/Bhopal buses go to Sarwate or AICTSL Navlakha/Vijay Nagar."
  },
  {
    name: "Bhawarkuan, Indore",
    aliases: ["bhawarkuan", "bhawarkua", "holkar college indore", "student hub indore"],
    district: "Indore",
    state: "Madhya Pradesh",
    type: "student_hub",
    lat: 22.6902,
    lng: 75.8648,
    busStand: "Navlakha / Teen Imli / Sarwate Bus Stand",
    busStandLat: 22.7014,
    busStandLng: 75.8768,
    beginnerTip: "Take a Rapido Bike/Auto or iBus to Navlakha or Sarwate Bus Stand (10-15 mins, ₹15-₹45)."
  },
  {
    name: "Vijay Nagar, Indore",
    aliases: ["vijay nagar", "vijaynagar indore", "radisson indore"],
    district: "Indore",
    state: "Madhya Pradesh",
    type: "student_hub",
    lat: 22.7533,
    lng: 75.8937,
    busStand: "AICTSL Vijay Nagar / Dewas Naka Bus Point",
    busStandLat: 22.7587,
    busStandLng: 75.9016,
    beginnerTip: "Board AICTSL/Chartered buses from Radisson Square or take iBus straight to Sarwate Bus Stand."
  },
  {
    name: "Khargone",
    aliases: ["khargone", "west nimar"],
    district: "Khargone",
    state: "Madhya Pradesh",
    type: "town",
    lat: 21.8234,
    lng: 75.6139,
    busStand: "Khargone Main Bus Stand (Bistan Road)",
    busStandLat: 21.8266,
    busStandLng: 75.6122,
    beginnerTip: "Direct buses arrive at Khargone Main Bus Stand; shared autos and Magic vans wait right outside Gate 1 for nearby villages."
  },
  {
    name: "Kasrawad",
    aliases: ["kasrawad", "kasrawad khargone"],
    district: "Khargone",
    state: "Madhya Pradesh",
    type: "rural_tehsil",
    lat: 22.1333,
    lng: 75.6033,
    busStand: "Kasrawad Bus Stand (NH-347C)",
    busStandLat: 22.1321,
    busStandLng: 75.6025,
    beginnerTip: "Indore-Khargone buses stop at Kasrawad Bus Stand. Shared autos connect to nearby villages like Balgaon & Pipri."
  },
  {
    name: "Maheshwar",
    aliases: ["maheshwar", "maheshwar ghat"],
    district: "Khargone",
    state: "Madhya Pradesh",
    type: "rural_town",
    lat: 22.1763,
    lng: 75.5880,
    busStand: "Maheshwar Bus Stand (Dhamnod Road)",
    busStandLat: 22.1795,
    busStandLng: 75.5861,
    beginnerTip: "Take a Khargone/Dhamnod bus from Indore, get down at Dhamnod Phata or direct Maheshwar bus; e-rickshaws cost ₹20 inside town."
  },
  {
    name: "Sanawad",
    aliases: ["sanawad", "sanawad khargone"],
    district: "Khargone",
    state: "Madhya Pradesh",
    type: "rural_town",
    lat: 22.1731,
    lng: 76.0686,
    busStand: "Sanawad Bus Stand (Khandwa Road)",
    busStandLat: 22.1742,
    busStandLng: 76.0672,
    beginnerTip: "Frequent buses from Indore via Simrol-Barwaha highway; drop at Sanawad Bus Stand near Railway Crossing."
  },
  {
    name: "Barwaha",
    aliases: ["barwaha", "badwaha"],
    district: "Khargone",
    state: "Madhya Pradesh",
    type: "rural_town",
    lat: 22.2535,
    lng: 76.0369,
    busStand: "Barwaha Main Bus Stand",
    busStandLat: 22.2546,
    busStandLng: 76.0358,
    beginnerTip: "Buses from Indore Navlakha/Teen Imli run every 20 mins via Simrol Ghat. Prefer daytime travel on Ghat section."
  },
  {
    name: "Bhikangaon",
    aliases: ["bhikangaon", "bhikangaon khargone"],
    district: "Khargone",
    state: "Madhya Pradesh",
    type: "rural_tehsil",
    lat: 21.8685,
    lng: 75.9557,
    busStand: "Bhikangaon Bus Stand",
    busStandLat: 21.8695,
    busStandLng: 75.9548,
    beginnerTip: "Either take a direct Bhikangaon/Khandwa bus via Sanawad or change at Khargone Bus Stand."
  },
  {
    name: "Gogawan",
    aliases: ["gogawan", "gogawa"],
    district: "Khargone",
    state: "Madhya Pradesh",
    type: "village",
    lat: 21.8842,
    lng: 75.7368,
    busStand: "Gogawan Chauraha / Khargone Bus Stand (14 km)",
    busStandLat: 21.8845,
    busStandLng: 75.7361,
    beginnerTip: "Take bus to Khargone Bus Stand, then board a shared Tata Magic / auto to Gogawan (25 mins, ₹25-₹30)."
  },
  {
    name: "Segaon",
    aliases: ["segaon", "segaon khargone"],
    district: "Khargone",
    state: "Madhya Pradesh",
    type: "village",
    lat: 21.8427,
    lng: 75.3835,
    busStand: "Segaon Bus Stand",
    busStandLat: 21.8432,
    busStandLng: 75.3829,
    beginnerTip: "Board Julwania/Sendhwa or Segaon bus from Khargone Bus Stand; shared jeeps operate till 7:00 PM."
  },
  {
    name: "Barwani",
    aliases: ["barwani", "badwani"],
    district: "Barwani",
    state: "Madhya Pradesh",
    type: "town",
    lat: 22.0365,
    lng: 74.9001,
    busStand: "Barwani New Bus Stand",
    busStandLat: 22.0384,
    busStandLng: 74.9032,
    beginnerTip: "Direct buses run from Gangwal/Rajendra Nagar Indore via Khalghat-Thikri-Anjad."
  },
  {
    name: "Sendhwa",
    aliases: ["sendhwa", "sendhwa barwani"],
    district: "Barwani",
    state: "Madhya Pradesh",
    type: "rural_town",
    lat: 21.6826,
    lng: 75.0956,
    busStand: "Sendhwa Bus Stand (AB Road NH-52)",
    busStandLat: 21.6844,
    busStandLng: 75.0942,
    beginnerTip: "Take any AB Road express bus from Indore Rajendra Nagar / Rau Bypass; stops at Sendhwa Bus Stand."
  },
  {
    name: "Dhamnod",
    aliases: ["dhamnod", "dhamnod dhar"],
    district: "Dhar",
    state: "Madhya Pradesh",
    type: "rural_town",
    lat: 22.2121,
    lng: 75.4685,
    busStand: "Dhamnod Bus Stand (AB Road)",
    busStandLat: 22.2136,
    busStandLng: 75.4671,
    beginnerTip: "Major highway junction on AB Road for Maheshwar, Mandleshwar, Kasrawad, and Barwani."
  },
  {
    name: "Dewas",
    aliases: ["dewas", "dewas bus stand"],
    district: "Dewas",
    state: "Madhya Pradesh",
    type: "town",
    lat: 22.9676,
    lng: 76.0534,
    busStand: "Dewas Main Bus Stand (AB Road)",
    busStandLat: 22.9665,
    busStandLng: 76.0518,
    beginnerTip: "AICTSL city buses & redBus intercity buses run every 10 mins from Indore Sarwate & Vijay Nagar."
  },
  {
    name: "Sonkatch",
    aliases: ["sonkatch", "sonkutch"],
    district: "Dewas",
    state: "Madhya Pradesh",
    type: "rural_tehsil",
    lat: 22.9693,
    lng: 76.3497,
    busStand: "Sonkatch Bus Stand (Bhopal Highway)",
    busStandLat: 22.9688,
    busStandLng: 76.3489,
    beginnerTip: "Take any Indore-Bhopal or Dewas-Ashta bus from Sarwate/AICTSL; alight at Sonkatch Bus Stand."
  },
  {
    name: "Bagli",
    aliases: ["bagli", "bagli dewas"],
    district: "Dewas",
    state: "Madhya Pradesh",
    type: "rural_tehsil",
    lat: 22.6512,
    lng: 76.3536,
    busStand: "Bagli Bus Stand",
    busStandLat: 22.6518,
    busStandLng: 76.3530,
    beginnerTip: "Direct rural buses from Indore Navlakha via Kampel-Chapda or via Dewas-Hatpipliya."
  },
  {
    name: "Hatpipliya",
    aliases: ["hatpipliya", "hatpiplya"],
    district: "Dewas",
    state: "Madhya Pradesh",
    type: "rural_tehsil",
    lat: 22.7717,
    lng: 76.2981,
    busStand: "Hatpipliya Bus Stand",
    busStandLat: 22.7722,
    busStandLng: 76.2974,
    beginnerTip: "Connect via Dewas Bus Stand or direct rural bus from Indore Navlakha."
  },
  {
    name: "Kannod",
    aliases: ["kannod", "kannod dewas"],
    district: "Dewas",
    state: "Madhya Pradesh",
    type: "rural_tehsil",
    lat: 22.6673,
    lng: 76.7376,
    busStand: "Kannod Bus Stand (Nemawar Road)",
    busStandLat: 22.6680,
    busStandLng: 76.7369,
    beginnerTip: "Take Indore-Harda / Kannod bus from Sarwate or Teen Imli via Double Chowki-Chapda."
  },
  {
    name: "Ujjain",
    aliases: ["ujjain", "nanakheda ujjain", "dewas gate ujjain"],
    district: "Ujjain",
    state: "Madhya Pradesh",
    type: "city_hub",
    lat: 23.1765,
    lng: 75.7885,
    busStand: "Nanakheda / Dewas Gate Bus Stand, Ujjain",
    busStandLat: 23.1588,
    busStandLng: 75.7924,
    beginnerTip: "Chartered & MP buses run every 15 mins from Indore Aurobindo / Sarwate to Nanakheda Bus Stand."
  },
  {
    name: "Sehore",
    aliases: ["sehore", "sehore bus stand"],
    district: "Sehore",
    state: "Madhya Pradesh",
    type: "town",
    lat: 23.2032,
    lng: 77.0844,
    busStand: "Sehore Main Bus Stand",
    busStandLat: 23.2015,
    busStandLng: 77.0858,
    beginnerTip: "Take any Indore-Bhopal Chartered/redBus express; stops at Sehore Bypass or Main Bus Stand."
  },
  {
    name: "Ashta",
    aliases: ["ashta", "ashta sehore"],
    district: "Sehore",
    state: "Madhya Pradesh",
    type: "rural_town",
    lat: 23.0218,
    lng: 76.7219,
    busStand: "Ashta Bus Stand (Indore-Bhopal Road)",
    busStandLat: 23.0226,
    busStandLng: 76.7208,
    beginnerTip: "Frequent buses from Indore via Dewas-Sonkatch; Ashta Bus Stand has autos for rural panchayats."
  },
  {
    name: "Dhar",
    aliases: ["dhar", "dhar bus stand"],
    district: "Dhar",
    state: "Madhya Pradesh",
    type: "town",
    lat: 22.5937,
    lng: 75.2977,
    busStand: "Dhar Main Bus Stand",
    busStandLat: 22.5964,
    busStandLng: 75.3011,
    beginnerTip: "Take Gangwal Bus Stand bus via Betma-Lebad; 1.5 hr easy highway route."
  },
  {
    name: "Manawar",
    aliases: ["manawar", "manawar dhar"],
    district: "Dhar",
    state: "Madhya Pradesh",
    type: "rural_tehsil",
    lat: 22.2385,
    lng: 75.0872,
    busStand: "Manawar Bus Stand",
    busStandLat: 22.2392,
    busStandLng: 75.0865,
    beginnerTip: "Direct buses from Indore Gangwal via Dhar-Bakaner or via Dhamnod-Khalghat."
  },
  {
    name: "Khandwa",
    aliases: ["khandwa", "east nimar"],
    district: "Khandwa",
    state: "Madhya Pradesh",
    type: "town",
    lat: 21.8257,
    lng: 76.3526,
    busStand: "Khandwa New Bus Stand",
    busStandLat: 21.8278,
    busStandLng: 76.3501,
    beginnerTip: "Direct AC/Non-AC buses run via Barwaha-Sanawad-Deshgaon from Indore Sarwate."
  },
  {
    name: "Mhow",
    aliases: ["mhow", "dr ambedkar nagar", "ambedkar nagar"],
    district: "Indore",
    state: "Madhya Pradesh",
    type: "rural_town",
    lat: 22.5524,
    lng: 75.7565,
    busStand: "Mhow Bus Stand / Kishanganj",
    busStandLat: 22.5542,
    busStandLng: 75.7581,
    beginnerTip: "Cheap AICTSL city bus M-1/M-2 runs directly from Indore Rajwada/Bhawarkuan every 15 mins."
  },
  {
    name: "Pithampur",
    aliases: ["pithampur", "pithampur sector 3"],
    district: "Dhar",
    state: "Madhya Pradesh",
    type: "town",
    lat: 22.6075,
    lng: 75.6852,
    busStand: "Pithampur Bus Stand (Mhow-Neemuch Road)",
    busStandLat: 22.6081,
    busStandLng: 75.6844,
    beginnerTip: "Take AICTSL Pithampur bus or shared auto from Rau Circle / Rajendra Nagar."
  },
  {
    name: "Bhopal",
    aliases: ["bhopal", "isbt bhopal", "nadra bus stand"],
    district: "Bhopal",
    state: "Madhya Pradesh",
    type: "city_hub",
    lat: 23.2599,
    lng: 77.4126,
    busStand: "ISBT Bhopal (Habibganj / Rani Kamalapati)",
    busStandLat: 23.2292,
    busStandLng: 77.4396,
    beginnerTip: "Chartered AC & Non-AC buses run every 15 mins from Indore AICTSL/Vijay Nagar via Dewas-Ashta-Sehore."
  },
  {
    name: "Harda",
    aliases: ["harda", "harda bus stand"],
    district: "Harda",
    state: "Madhya Pradesh",
    type: "rural_town",
    lat: 22.3396,
    lng: 77.0942,
    busStand: "Harda Main Bus Stand",
    busStandLat: 22.3408,
    busStandLng: 77.0931,
    beginnerTip: "Direct buses from Indore via Chapda-Kannod-Khategaon-Nemawar."
  },
  {
    name: "Betul",
    aliases: ["betul", "betul bus stand"],
    district: "Betul",
    state: "Madhya Pradesh",
    type: "town",
    lat: 21.9012,
    lng: 77.8961,
    busStand: "Betul Main Bus Stand",
    busStandLat: 21.9024,
    busStandLng: 77.8950,
    beginnerTip: "Overnight and morning buses run from Indore via Harda-Timarni-Chicholi."
  },
  {
    name: "Jabalpur",
    aliases: ["jabalpur", "jabalur", "jabalpur junction", "isbt jabalpur", "madan mahal"],
    district: "Jabalpur",
    state: "Madhya Pradesh",
    type: "city_hub",
    lat: 23.1815,
    lng: 79.9864,
    busStand: "ISBT Deendayal Chowk / Teen Patti Bus Stand, Jabalpur",
    busStandLat: 23.1927,
    busStandLng: 79.9145,
    beginnerTip: "Metro buses, shared autos, and Rapido run from Jabalpur Junction & Teen Patti towards Bhedaghat and ISBT."
  },
  {
    name: "Bhedaghat",
    aliases: ["bhedaghat", "bhedaghat jabalpur", "dhuandhar", "marble rocks"],
    district: "Jabalpur",
    state: "Madhya Pradesh",
    type: "rural_town",
    lat: 23.1288,
    lng: 79.8003,
    busStand: "Bhedaghat Chowk / Bus Stand",
    busStandLat: 23.1322,
    busStandLng: 79.8025,
    beginnerTip: "20 km from Jabalpur via Tilwara Ghat; Jabalpur City Metro buses, local shared autos, and trains (Bhedaghat station) connect frequently."
  },
  {
    name: "Katni",
    aliases: ["katni", "katni junction", "murwara"],
    district: "Katni",
    state: "Madhya Pradesh",
    type: "city_hub",
    lat: 23.8343,
    lng: 80.3894,
    busStand: "Katni Main Bus Stand",
    busStandLat: 23.8350,
    busStandLng: 80.3910,
    beginnerTip: "Frequent trains and buses connect Katni with Jabalpur, Satna, and Rewa."
  },
  {
    name: "Rewa",
    aliases: ["rewa", "rewa bus stand"],
    district: "Rewa",
    state: "Madhya Pradesh",
    type: "city_hub",
    lat: 24.5362,
    lng: 81.3037,
    busStand: "Rewa New Bus Stand (Sirmour Chowk)",
    busStandLat: 24.5385,
    busStandLng: 81.3015,
    beginnerTip: "Direct buses and trains connect Rewa with Satna, Katni, and Jabalpur."
  },
  {
    name: "Satna",
    aliases: ["satna", "satna junction"],
    district: "Satna",
    state: "Madhya Pradesh",
    type: "town",
    lat: 24.5797,
    lng: 80.8322,
    busStand: "Satna Bus Stand",
    busStandLat: 24.5782,
    busStandLng: 80.8340,
    beginnerTip: "Major rail and bus junction between Jabalpur, Katni, and Rewa."
  },
  {
    name: "Sagar",
    aliases: ["sagar", "sagar mp"],
    district: "Sagar",
    state: "Madhya Pradesh",
    type: "city_hub",
    lat: 23.8388,
    lng: 78.7378,
    busStand: "Sagar Main Bus Stand (Gopalganj)",
    busStandLat: 23.8364,
    busStandLng: 78.7402,
    beginnerTip: "Buses and trains connect Sagar with Bhopal, Bina, Katni, and Jabalpur."
  },
  {
    name: "Gwalior",
    aliases: ["gwalior", "gwalior junction"],
    district: "Gwalior",
    state: "Madhya Pradesh",
    type: "city_hub",
    lat: 26.2183,
    lng: 78.1828,
    busStand: "Gwalior ISBT / Jhansi Road Bus Stand",
    busStandLat: 26.2155,
    busStandLng: 78.1892,
    beginnerTip: "Express trains and intercity buses run daily to Bhopal, Indore, and Jhansi."
  },
  {
    name: "Narsinghpur",
    aliases: ["narsinghpur", "narsimhapur"],
    district: "Narsinghpur",
    state: "Madhya Pradesh",
    type: "rural_town",
    lat: 22.9461,
    lng: 79.1930,
    busStand: "Narsinghpur Main Bus Stand",
    busStandLat: 22.9472,
    busStandLng: 79.1945,
    beginnerTip: "Well connected via Jabalpur-Itarsi rail line and NH-44 buses."
  },
  {
    name: "Mandla",
    aliases: ["mandla", "mandla fort"],
    district: "Mandla",
    state: "Madhya Pradesh",
    type: "rural_town",
    lat: 22.5988,
    lng: 80.3712,
    busStand: "Mandla Bus Stand",
    busStandLat: 22.5994,
    busStandLng: 80.3720,
    beginnerTip: "Frequent buses from Jabalpur ISBT via Barela and Niwas."
  },
  {
    name: "Chhindwara",
    aliases: ["chhindwara", "chhindwara bus stand"],
    district: "Chhindwara",
    state: "Madhya Pradesh",
    type: "town",
    lat: 22.0574,
    lng: 78.9382,
    busStand: "Chhindwara Bus Stand",
    busStandLat: 22.0581,
    busStandLng: 78.9390,
    beginnerTip: "Direct buses and trains connect Chhindwara to Jabalpur, Betul, and Nagpur."
  },
  {
    name: "Itarsi",
    aliases: ["itarsi", "itarsi junction"],
    district: "Narmadapuram",
    state: "Madhya Pradesh",
    type: "town",
    lat: 22.6131,
    lng: 77.7662,
    busStand: "Itarsi Bus Stand (Near Railway Junction)",
    busStandLat: 22.6140,
    busStandLng: 77.7650,
    beginnerTip: "Major railway junction connecting Bhopal, Jabalpur, Khandwa, and Betul."
  },
  {
    name: "Omkareshwar",
    aliases: ["omkareshwar", "omkareshwar road", "mortakka"],
    district: "Khandwa",
    state: "Madhya Pradesh",
    type: "rural_town",
    lat: 22.2455,
    lng: 76.1510,
    busStand: "Omkareshwar Bus Stand",
    busStandLat: 22.2442,
    busStandLng: 76.1489,
    beginnerTip: "Frequent buses from Indore/Sanawad/Barwaha; shared autos connect Omkareshwar Road station to temple town."
  }
];

export function findLocalHub(query) {
  if (!query) return null;
  const q = String(query).trim().toLowerCase();
  const exact = RURAL_HUBS.find(
    h => h.name.toLowerCase() === q || h.aliases.includes(q)
  );
  if (exact) return exact;

  return RURAL_HUBS.find(
    h =>
      h.name.toLowerCase().includes(q) ||
      q.includes(h.name.toLowerCase()) ||
      h.aliases.some(a => a.includes(q) || q.includes(a))
  ) || null;
}

export function searchLocalHubs(query, limit = 8) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return RURAL_HUBS.slice(0, limit);
  return RURAL_HUBS.filter(
    h =>
      h.name.toLowerCase().includes(q) ||
      h.district.toLowerCase().includes(q) ||
      h.aliases.some(a => a.includes(q))
  ).slice(0, limit);
}

export function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = d => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function findNearestHub(lat, lng) {
  let best = RURAL_HUBS[0];
  let bestDist = Infinity;
  for (const hub of RURAL_HUBS) {
    const d = haversineKm(lat, lng, hub.lat, hub.lng);
    if (d < bestDist) {
      bestDist = d;
      best = hub;
    }
  }
  return { hub: best, distanceKm: Math.round(bestDist * 10) / 10 };
}
