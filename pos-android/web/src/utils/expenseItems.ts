import type { Lang } from '../types';

/**
 * Everyday purchases of a Gujarati thali hotel: [English, ગુજરાતી, हिन्दी]. The English name is what is saved (reports
 * and PDFs are English); the screen shows the item in the chosen language and search matches all three.
 * A name not in this list (custom item) is shown exactly as typed.
 */
export const EXPENSE_CATALOGUE: [string, string, string][] = [
  // Vegetables
  ['Vegetables', 'શાકભાજી', 'सब्ज़ियाँ'],
  ['Potato', 'બટાકા', 'आलू'],
  ['Onion', 'ડુંગળી', 'प्याज़'],
  ['Tomato', 'ટામેટાં', 'टमाटर'],
  ['Green chilli', 'લીલા મરચાં', 'हरी मिर्च'],
  ['Ginger', 'આદુ', 'अदरक'],
  ['Garlic', 'લસણ', 'लहसुन'],
  ['Coriander leaves', 'કોથમીર', 'हरा धनिया'],
  ['Lemon', 'લીંબુ', 'नींबू'],
  ['Curry leaves', 'મીઠો લીમડો', 'कढ़ी पत्ता'],
  ['Mint (Pudina)', 'ફુદીનો', 'पुदीना'],
  ['Brinjal', 'રીંગણ', 'बैंगन'],
  ['Lady finger (Bhindi)', 'ભીંડા', 'भिंडी'],
  ['Cabbage', 'કોબી', 'पत्ता गोभी'],
  ['Cauliflower', 'ફ્લાવર', 'फूलगोभी'],
  ['Bottle gourd (Dudhi)', 'દૂધી', 'लौकी'],
  ['Ivy gourd (Tindora)', 'ટીંડોરા', 'कुंदरू'],
  ['Cluster beans (Guvar)', 'ગુવાર', 'ग्वार फली'],
  ['Green peas', 'લીલા વટાણા', 'हरी मटर'],
  ['Capsicum', 'સિમલા મરચાં', 'शिमला मिर्च'],
  ['Cucumber', 'કાકડી', 'खीरा'],
  ['Carrot', 'ગાજર', 'गाजर'],
  ['Beetroot', 'બીટ', 'चुकंदर'],
  ['Fenugreek leaves (Methi)', 'મેથીની ભાજી', 'मेथी'],
  ['Spinach (Palak)', 'પાલક', 'पालक'],
  ['Sweet potato', 'શક્કરિયા', 'शकरकंद'],
  ['Raw banana', 'કાચા કેળા', 'कच्चा केला'],
  ['Drumstick', 'સરગવો', 'सहजन'],
  ['Surti papdi / Valor', 'પાપડી / વાલોર', 'सेम फली'],
  ['Ridge gourd (Turiya)', 'તુરીયા', 'तुरई'],
  ['Bitter gourd (Karela)', 'કારેલા', 'करेला'],
  ['Radish', 'મૂળા', 'मूली'],
  ['Spring onion', 'લીલી ડુંગળી', 'हरा प्याज़'],
  ['Raw mango', 'કાચી કેરી', 'कच्चा आम'],
  // Dairy
  ['Milk', 'દૂધ', 'दूध'],
  ['Curd / Buttermilk', 'દહીં / છાશ', 'दही / छाछ'],
  ['Curd (Dahi)', 'દહીં', 'दही'],
  ['Buttermilk (Chhash)', 'છાશ', 'छाछ'],
  ['Paneer', 'પનીર', 'पनीर'],
  ['Ghee', 'ઘી', 'घी'],
  ['Butter', 'માખણ', 'मक्खन'],
  ['Fresh cream (Malai)', 'મલાઈ', 'मलाई'],
  ['Mawa / Khoya', 'માવો', 'मावा / खोया'],
  ['Shrikhand', 'શ્રીખંડ', 'श्रीखंड'],
  // Grains & flours
  ['Groceries (Kirana)', 'કરિયાણું', 'किराना'],
  ['Flour (Atta)', 'ઘઉંનો લોટ', 'गेहूं का आटा'],
  ['Wheat', 'ઘઉં', 'गेहूं'],
  ['Bajra flour', 'બાજરીનો લોટ', 'बाजरे का आटा'],
  ['Jowar flour', 'જુવારનો લોટ', 'ज्वार का आटा'],
  ['Maize flour', 'મકાઈનો લોટ', 'मक्के का आटा'],
  ['Gram flour (Besan)', 'ચણાનો લોટ (બેસન)', 'बेसन'],
  ['Maida', 'મેંદો', 'मैदा'],
  ['Sooji / Rava', 'સોજી / રવો', 'सूजी / रवा'],
  ['Rice', 'ચોખા', 'चावल'],
  ['Basmati rice', 'બાસમતી ચોખા', 'बासमती चावल'],
  ['Poha', 'પૌંઆ', 'पोहा'],
  // Dal & pulses
  ['Dal / Pulses', 'દાળ / કઠોળ', 'दाल / दलहन'],
  ['Toor dal', 'તુવેર દાળ', 'अरहर / तूर दाल'],
  ['Moong dal', 'મગની દાળ', 'मूंग दाल'],
  ['Chana dal', 'ચણાની દાળ', 'चना दाल'],
  ['Urad dal', 'અડદની દાળ', 'उड़द दाल'],
  ['Masoor dal', 'મસૂરની દાળ', 'मसूर दाल'],
  ['Whole moong', 'આખા મગ', 'साबुत मूंग'],
  ['Kabuli chana', 'કાબુલી ચણા', 'काबुली चना'],
  ['Desi chana', 'દેશી ચણા', 'काला चना'],
  ['Rajma', 'રાજમા', 'राजमा'],
  ['Val', 'વાલ', 'वाल'],
  // Oil, spices, sugar
  ['Oil / Ghee', 'તેલ / ઘી', 'तेल / घी'],
  ['Groundnut oil', 'સીંગતેલ', 'मूंगफली का तेल'],
  ['Cottonseed oil', 'કપાસિયા તેલ', 'बिनौला तेल'],
  ['Sunflower oil', 'સૂરજમુખી તેલ', 'सूरजमुखी तेल'],
  ['Spices / Masala', 'મસાલા', 'मसाले'],
  ['Salt', 'મીઠું', 'नमक'],
  ['Turmeric powder', 'હળદર', 'हल्दी'],
  ['Red chilli powder', 'લાલ મરચું', 'लाल मिर्च पाउडर'],
  ['Dhana-jeeru powder', 'ધાણાજીરું', 'धनिया-जीरा पाउडर'],
  ['Garam masala', 'ગરમ મસાલો', 'गरम मसाला'],
  ['Cumin seeds (Jeeru)', 'જીરું', 'जीरा'],
  ['Mustard seeds (Rai)', 'રાઈ', 'राई'],
  ['Asafoetida (Hing)', 'હિંગ', 'हींग'],
  ['Sesame seeds (Tal)', 'તલ', 'तिल'],
  ['Peanuts (Sing)', 'સીંગદાણા', 'मूंगफली'],
  ['Kasuri methi', 'કસૂરી મેથી', 'कसूरी मेथी'],
  ['Sugar / Jaggery', 'ખાંડ / ગોળ', 'चीनी / गुड़'],
  ['Sugar', 'ખાંડ', 'चीनी'],
  ['Jaggery (Gol)', 'ગોળ', 'गुड़'],
  ['Pickle (Athanu)', 'અથાણું', 'अचार'],
  ['Papad', 'પાપડ', 'पापड़'],
  ['Farsan / Namkeen', 'ફરસાણ / નમકીન', 'फरसाण / नमकीन'],
  ['Sweets (Mithai)', 'મીઠાઈ', 'मिठाई'],
  ['Dry fruits', 'સૂકો મેવો', 'सूखे मेवे'],
  ['Tea leaves', 'ચા પત્તી', 'चाय पत्ती'],
  ['Fruits', 'ફળ', 'फल'],
  // Drinks
  ['Drinking water', 'પીવાનું પાણી', 'पीने का पानी'],
  ['Water bottles / Jar', 'પાણીની બોટલ / જગ', 'पानी की बोतल / जार'],
  ['Cold drinks stock', 'ઠંડાં પીણાં', 'कोल्ड ड्रिंक स्टॉक'],
  ['Ice', 'બરફ', 'बर्फ़'],
  ['Soda', 'સોડા', 'सोडा'],
  // Fuel, packing, cleaning
  ['Gas cylinder', 'ગેસ સિલિન્ડર', 'गैस सिलेंडर'],
  ['Wood / Coal', 'લાકડાં / કોલસો', 'लकड़ी / कोयला'],
  ['Disposables / Packing', 'ડિસ્પોઝેબલ / પેકિંગ', 'डिस्पोज़ेबल / पैकिंग'],
  ['Parcel containers', 'પાર્સલ ડબ્બા', 'पार्सल डिब्बे'],
  ['Aluminium foil', 'એલ્યુમિનિયમ ફોઈલ', 'एल्युमिनियम फॉइल'],
  ['Paper plates / Bowls', 'કાગળની ડીશ / વાટકી', 'पेपर प्लेट / कटोरी'],
  ['Carry bags', 'થેલી', 'थैली'],
  ['Tissue paper', 'ટિશ્યુ પેપર', 'टिशू पेपर'],
  ['Printer paper roll', 'પ્રિન્ટર પેપર રોલ', 'प्रिंटर पेपर रोल'],
  ['Cleaning supplies', 'સફાઈનો સામાન', 'सफ़ाई का सामान'],
  ['Dish wash soap', 'વાસણ ધોવાનો સાબુ', 'बर्तन धोने का साबुन'],
  ['Phenyl / Floor cleaner', 'ફિનાઈલ', 'फिनाइल'],
  ['Detergent', 'ડિટર્જન્ટ', 'डिटर्जेंट'],
  // Bills & running costs
  ['Electricity bill', 'લાઈટ બિલ', 'बिजली का बिल'],
  ['Water bill', 'પાણીનું બિલ', 'पानी का बिल'],
  ['Staff salary / Wages', 'સ્ટાફ પગાર / મજૂરી', 'स्टाफ़ वेतन / मज़दूरी'],
  ['Staff advance', 'સ્ટાફ ઉપાડ', 'स्टाफ़ एडवांस'],
  ['Rent', 'ભાડું', 'किराया'],
  ['Repair / Maintenance', 'રિપેર / મેન્ટેનન્સ', 'मरम्मत / रखरखाव'],
  ['Utensils', 'વાસણ', 'बर्तन'],
  ['Transport / Fuel', 'ભાડું-વાહન / પેટ્રોલ', 'परिवहन / ईंधन'],
  ['Mobile / Internet recharge', 'મોબાઈલ / ઈન્ટરનેટ રિચાર્જ', 'मोबाइल / इंटरनेट रिचार्ज'],
  ['Pooja / Dharmada', 'પૂજા / ધર્માદા', 'पूजा / धर्मादा'],
  ['Other', 'અન્ય', 'अन्य'],
];

/** Default expense list = the whole catalogue (English names). */
export const DEFAULT_EXPENSE_ITEMS = EXPENSE_CATALOGUE.map((x) => x[0]);

const byEn = new Map(EXPENSE_CATALOGUE.map((x) => [x[0].toLowerCase(), x]));
const COL: Record<Lang, 0 | 1 | 2> = { en: 0, gu: 1, hi: 2 };

/** Name to show in the chosen language (custom names unchanged). */
export const expenseLabel = (name: string, lang: Lang) => byEn.get(name.toLowerCase())?.[COL[lang]] ?? name;

/** Every spelling of an item (for search in any language). */
export const expenseSearchText = (name: string) => (byEn.get(name.toLowerCase()) ?? [name]).join(' ');

/** Letters + digits of any script, lower-cased (Gujarati/Hindi vowel signs kept, so they can be searched). */
export const normText = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');

/** Typed name → the catalogue's English name when it is a known item in any language (so it shows translated). */
export const canonicalExpense = (typed: string) => {
  const n = normText(typed);
  return EXPENSE_CATALOGUE.find((x) => x.some((v) => normText(v) === n))?.[0] ?? typed;
};
