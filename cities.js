/* Destinations and origins for Find destinations.
   Prices are generated at random for now; real fares come later.
   wiki = the Wikipedia article used for the photo and credit. */
const CITIES = [
  { name: 'Dubai', country: 'United Arab Emirates', lat: 25.2048, lon: 55.2708, wiki: 'Dubai', highlights: ['Desert safari', 'Old Dubai souks', 'Skyline viewpoints'] },
  { name: 'Abu Dhabi', country: 'United Arab Emirates', lat: 24.4539, lon: 54.3773, wiki: 'Abu_Dhabi', highlights: ['Sheikh Zayed Mosque', 'Louvre Abu Dhabi', 'Corniche walk'] },
  { name: 'Istanbul', country: 'Turkey', lat: 41.0082, lon: 28.9784, wiki: 'Istanbul', highlights: ['Sultanahmet old city', 'Bosphorus ferry', 'Grand Bazaar'] },
  { name: 'Tbilisi', country: 'Georgia', lat: 41.7151, lon: 44.8271, wiki: 'Tbilisi', highlights: ['Old Town at dusk', 'Sulfur bath district', 'Cable car up Mtatsminda'] },
  { name: 'Yerevan', country: 'Armenia', lat: 40.1792, lon: 44.4991, wiki: 'Yerevan', highlights: ['Cascade stairs', 'Vernissage market', 'Mount Ararat views'] },
  { name: 'Baku', country: 'Azerbaijan', lat: 40.4093, lon: 49.8671, wiki: 'Baku', highlights: ['Old City walls', 'Flame Towers', 'Caspian seafront'] },
  { name: 'Cairo', country: 'Egypt', lat: 30.0444, lon: 31.2357, wiki: 'Cairo', highlights: ['Pyramids of Giza', 'Khan el-Khalili', 'Islamic Cairo'] },
  { name: 'Amman', country: 'Jordan', lat: 31.9454, lon: 35.9284, wiki: 'Amman', highlights: ['Citadel hill', 'Roman theatre', 'Rainbow Street'] },
  { name: 'Athens', country: 'Greece', lat: 37.9838, lon: 23.7275, wiki: 'Athens', highlights: ['Acropolis', 'Plaka old town', 'Island day ferries'] },
  { name: 'Rome', country: 'Italy', lat: 41.9028, lon: 12.4964, wiki: 'Rome', highlights: ['Colosseum', 'Trastevere evenings', 'Vatican Museums'] },
  { name: 'Barcelona', country: 'Spain', lat: 41.3874, lon: 2.1686, wiki: 'Barcelona', highlights: ['Sagrada Família', 'Gothic Quarter', 'Beach and tapas'] },
  { name: 'Madrid', country: 'Spain', lat: 40.4168, lon: -3.7038, wiki: 'Madrid', highlights: ['Prado Museum', 'Retiro Park', 'Tapas crawl'] },
  { name: 'Lisbon', country: 'Portugal', lat: 38.7223, lon: -9.1393, wiki: 'Lisbon', highlights: ['Tram 28', 'Alfama fado nights', 'Belém pastries'] },
  { name: 'Porto', country: 'Portugal', lat: 41.1579, lon: -8.6291, wiki: 'Porto', highlights: ['Douro river cruise', 'Livraria Lello', 'Port wine cellars'] },
  { name: 'Paris', country: 'France', lat: 48.8566, lon: 2.3522, wiki: 'Paris', highlights: ['Louvre', 'Montmartre', 'Seine walks'] },
  { name: 'London', country: 'United Kingdom', lat: 51.5074, lon: -0.1278, wiki: 'London', highlights: ['Free museums', 'Camden Market', 'Thames walk'] },
  { name: 'Berlin', country: 'Germany', lat: 52.52, lon: 13.405, wiki: 'Berlin', highlights: ['Museum Island', 'East Side Gallery', 'Street food markets'] },
  { name: 'Vienna', country: 'Austria', lat: 48.2082, lon: 16.3738, wiki: 'Vienna', highlights: ['Coffee houses', 'Schönbrunn Palace', 'Naschmarkt'] },
  { name: 'Prague', country: 'Czechia', lat: 50.0755, lon: 14.4378, wiki: 'Prague', highlights: ['Charles Bridge', 'Old Town Square', 'Beer halls'] },
  { name: 'Budapest', country: 'Hungary', lat: 47.4979, lon: 19.0402, wiki: 'Budapest', highlights: ['Thermal baths', 'Parliament at night', 'Ruin bars'] },
  { name: 'Kraków', country: 'Poland', lat: 50.0647, lon: 19.945, wiki: 'Kraków', highlights: ['Main Square', 'Wawel Castle', 'Salt mine day trip'] },
  { name: 'Tirana', country: 'Albania', lat: 41.3275, lon: 19.8187, wiki: 'Tirana', highlights: ['Pyramid of Tirana', 'Blloku cafés', 'Beach at Durrës'] },
  { name: 'Sarajevo', country: 'Bosnia and Herzegovina', lat: 43.8563, lon: 18.4131, wiki: 'Sarajevo', highlights: ['Baščaršija bazaar', 'Latin Bridge', 'Mountain hikes'] },
  { name: 'Belgrade', country: 'Serbia', lat: 44.7866, lon: 20.4489, wiki: 'Belgrade', highlights: ['Kalemegdan fortress', 'Skadarlija nights', 'River clubs'] },
  { name: 'Amsterdam', country: 'Netherlands', lat: 52.3676, lon: 4.9041, wiki: 'Amsterdam', highlights: ['Canal cruise', 'Rijksmuseum', 'Bike rides'] },
  { name: 'Copenhagen', country: 'Denmark', lat: 55.6761, lon: 12.5683, wiki: 'Copenhagen', highlights: ['Nyhavn harbour', 'Tivoli Gardens', 'Harbour baths'] },
  { name: 'Bangkok', country: 'Thailand', lat: 13.7563, lon: 100.5018, wiki: 'Bangkok', highlights: ['Grand Palace', 'Night markets', 'Floating markets'] },
  { name: 'Tokyo', country: 'Japan', lat: 35.6762, lon: 139.6503, wiki: 'Tokyo', highlights: ['Shibuya crossing', 'Asakusa temples', 'Tsukiji food'] },
  { name: 'Kuala Lumpur', country: 'Malaysia', lat: 3.139, lon: 101.6869, wiki: 'Kuala_Lumpur', highlights: ['Petronas Towers', 'Batu Caves', 'Hawker food'] },
  { name: 'Almaty', country: 'Kazakhstan', lat: 43.222, lon: 76.8512, wiki: 'Almaty', highlights: ['Mountain cable car', 'Panfilov Park', 'Tian Shan day trips'] },
  { name: 'Marrakech', country: 'Morocco', lat: 31.6295, lon: -7.9811, wiki: 'Marrakesh', highlights: ['Jemaa el-Fnaa', 'Majorelle Garden', 'Medina souks'] },
  { name: 'Nairobi', country: 'Kenya', lat: -1.2921, lon: 36.8219, wiki: 'Nairobi', highlights: ['National Park safari', 'Giraffe Centre', 'Karen Blixen Museum'] }
];

/* Countries can be picked as an origin. Their map point is the capital. */
const ORIGIN_COUNTRIES = [
  { name: 'Spain', lat: 40.4168, lon: -3.7038 },
  { name: 'United Kingdom', lat: 51.5074, lon: -0.1278 },
  { name: 'Egypt', lat: 30.0444, lon: 31.2357 },
  { name: 'Turkey', lat: 41.0082, lon: 28.9784 },
  { name: 'Italy', lat: 41.9028, lon: 12.4964 },
  { name: 'Germany', lat: 52.52, lon: 13.405 },
  { name: 'France', lat: 48.8566, lon: 2.3522 },
  { name: 'Jordan', lat: 31.9454, lon: 35.9284 },
  { name: 'India', lat: 28.7041, lon: 77.1025 },
  { name: 'Japan', lat: 35.6762, lon: 139.6503 },
  { name: 'Saudi Arabia', lat: 24.7136, lon: 46.6753 },
  { name: 'United Arab Emirates', lat: 25.2048, lon: 55.2708 }
];
