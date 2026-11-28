// Every player-facing string of the fares loop, in one place. Passengers are
// fictional and unnamed; lines are picked by trip number, never by a person's look.
// {place} = destination name from the map, {name} = DRIVER_NAME, {n} = rupees.

// The player's driver (placeholder: the owner will choose the final name). Used only via this constant.
export const DRIVER_NAME = 'Bablu';

// TODO: Marathi lines pending owner review
export const FARE_TEXT = {
  introTitle: '{name} · रिक्षावाला, Latur',
  introGoal: 'हात दाखवणाऱ्या प्रवाशाजवळ थांबा, ठिकाणी पोचवा आणि ₹ कमवा!',
  introGoalEn: 'Stop by a waving passenger, drop them off, earn ₹',
  introTap: 'टॅप करा / any key',
  hailPin: 'रिक्षा!',
  firstHail: 'हात दाखवणाऱ्याजवळ थांबा · stop next to a waving passenger',
  target: 'आजचं टार्गेट ₹{n}',
  trips: '{n} फेऱ्या',
  tripTo: '{place}',
  tripFare: 'भाडं ₹{n}',
  tipTag: '+टिप',
  paidPop: '+₹{n}',
  // said by the passenger on getting in (the destination)
  dest: ['{place} ला चला, भाऊ!', 'भाऊ, {place} पर्यंत सोडा ना.', 'Bhaiya, {place} chalo!', '{place}, जरा लवकर हं!', 'Seedha {place}, boss!', '{place} ला जायचंय, चला.'],
  // on being dropped
  thanks: ['धन्यवाद भाऊ!', 'मस्त चालवली, थँक्यू!', 'Shukriya, bhau!', 'वेळेवर पोचवलं, छान!', 'Thank you, phir milenge!', 'एकदम भारी राईड!'],
  // fare lost: you got out / took another vehicle / a challan
  complaint: ['अरे! मध्येच सोडलं?', 'काय हे भाऊ, मी चालत जातो.', 'Arre, beech mein hi utaar diya?', 'जाऊ दे, दुसरी रिक्षा बघतो.', 'Paise nahi milenge, haan!'],
  lostPrompt: 'प्रवासी उतरला · fare lost',
  challanWallet: 'बटव्यातून ₹{n} गेले',
  challanWalletEmpty: 'बटवा रिकामा, नशीब!',
  goalHead: 'टार्गेट पूर्ण!',
  goalAmt: '₹{n}',
  goalLine: 'शाब्बास {name}!',
  goalNext: 'पुढचं टार्गेट ₹{n}',
};
// fill {place} / {name} / {n}
export function fmt(s, v = {}) { return s.replace(/\{(\w+)\}/g, (m, k) => (k === 'name' ? DRIVER_NAME : v[k] !== undefined ? String(v[k]) : m)); }
