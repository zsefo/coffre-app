/**
 * Classement automatique d'une opération d'après le nom du commerçant.
 * Les règles de l'utilisateur (« Toujours classer X ici ») passent avant ;
 * ce dictionnaire sert pour tout le reste. L'ordre compte : le premier qui correspond gagne.
 */
const EXPENSE_RULES: [string, RegExp][] = [
  // Mouvements entre ses propres comptes et poches
  ['virements', /\b(pocket|poche|vault|coffre|savings|epargne|exchanged? to|change en|to eur|vers eur)\b/],
  // Spécifiques avant les génériques (« uber eats » avant « uber », « amazon prime » avant « amazon »…)
  ['restos', /\b(uber ?eats|deliveroo|just ?eat|frichti|too good to go)\b/],
  [
    'abonnements',
    /\b(netflix|spotify|deezer|disney|canal|amazon prime|prime video|youtube|apple com bill|icloud|claude|anthropic|openai|chatgpt|sfr|red by sfr|free mobile|bouygues|orange|sosh|basic ?fit|fitness park|playstation plus|game pass|studyfetch|tryhackme|notion|canva|duolingo|crunchyroll|adn|molotov|audible|dazn)\b/,
  ],
  [
    'decrocho',
    /\b(n ?8 ?n|elevenlabs|eleven labs|twilio|ovh|ovhcloud|namecheap|gandi|ionos|hostinger|porkbun|vercel|render com|netlify|supabase|make com|zapier|godaddy|urssaf|inpi|institut national de la propriete industrielle)\b/,
  ],
  ['choom', /\b(zooplus|maxi ?zoo|animalis|wanimo|feli ?cite|veterinaire|clinique vet|croquettes?|animalerie|zoomalia|medor et compagnie)\b/],
  ['loisirs', /\b(fnac spectacles|ticketmaster|steam|ugc|pathe|gaumont|mk ?2|cinema|playstation|xbox|nintendo|epic games|riot|twitch|bowling|escape|concert|billetreduc|lasergame|karting|instant gaming|eneba|g2a|shotgun|billett?erie|festival|ingresse|helloasso|weezevent|dice|urban ?soccer|soccer|escalade|piscine|musee)\b/],
  [
    'restos',
    /\b(mc ?donald|mcdo|burger king|kfc|quick|subway|five guys|o ?tacos|domino|pizza|starbucks|columbus|boulangerie|fournil|paul|brioche doree|mie caline|marie blachere|pret a manger|sushi|kebab|tacos|restaurant|resto|brasserie|bistrot|cafe|coffee|bar|pub|crous|cafeteria|creperie|crepes?|burger|poke|ramen|follow ?eat|selecta|snacks?|snac|salon de the|pizzas|donuts?|distributeur|alimentation automatique|alim automatique)\b/,
  ],
  [
    'courses',
    /\b(lidl|aldi|carrefour|monoprix|monop|franprix|auchan|leclerc|intermarche|super u|hyper u|u express|magasin u|utile|casino|geant|picard|netto|leader price|g ?20|biocoop|naturalia|grand frais|spar|vival|coccinelle|cora|match|coop|la vie claire|bio c bon|marche|market|primeur|epicerie|alimentacion|alimentation)\b/,
  ],
  [
    'transport',
    /\b(ratp|sncf|navigo|idf mobilites|ile de france mobilites|uber|bolt|heetch|g ?7|free ?now|lime|dott|tier|velib|voi|blablacar|flixbus|ouigo|trainline|total|totalenergies|esso|shell|bp|avia|parking|indigo|saemes|peage|vinci|autoroutes?|tcl|rtm|lepilote|metropole|mobilite|tisseo|tbm|ilevia|transpole|alpbus|zou|metro|emt)\b/,
  ],
  [
    'shopping',
    /\b(amazon|amzn|temu|aliexpress|shein|zara|h ?& ?m|hm|uniqlo|decathlon|fnac|darty|boulanger|ikea|action|primark|vinted|leboncoin|cdiscount|apple|sephora|nocibe|kiko|lush|kiabi|jules|celio|bershka|pull ?and ?bear|zalando|asos|nike|adidas|foot locker|snipes|ldlc|cultura|normal|hema|gifi|la foir fouille|castorama|leroy merlin|printoclock|pearl|relay|wearyourebrand|new walkings|coiffure|coiffeur|capelli|barber)\b/,
  ],
  ['sante', /\b(pharmacie|phcie|pharma|doctolib|medecin|docteur|dentiste|dentaire|opticien|optique|laboratoire|labo|mutuelle|hopital|kine|osteo|ameli)\b/],
  ['logement', /\b(loyer|edf|engie|eau de|veolia|suez|assurance habitation|lemonade)\b/],
  // Retraits, tabac et vape : dans « Autres »
  ['autres', /\b(tabac|tabacos|cigarettes?|cigaretteelec|vape|aromes et liquides|e liquide)\b/],
]

/** Virement envoyé à une personne : on ne devine pas, il reste « À classer ». */
const TO_PERSON = /^(to|vers|transfer to|virement (a|vers|pour)|envoye a|payment to|paiement a)\b/

export interface CategorizeInput {
  merchant: string | null
  label: string
  amount_cents: number
  /** Type d'opération de la banque (ex. CARD_PAYMENT, TRANSFER, CARD_REFUND), si connu. */
  type?: string
}

/** Catégorie proposée, ou null si on ne sait pas (l'opération reste « À classer »). */
export function autoCategory({ merchant, label, amount_cents, type = '' }: CategorizeInput): string | null {
  // Minuscules, sans accents ni ponctuation, mais avec les chiffres (« n8n », « mk2 », « g20 »)
  const key = (merchant ?? label)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9&]+/g, ' ')
    .trim()
  const t = type.toLowerCase()
  if (EXPENSE_RULES[0][1].test(key) || /exchange|change/.test(t)) return 'virements'

  if (amount_cents > 0) {
    // Un remboursement retourne dans la catégorie du commerçant (il ne compte pas comme un revenu)
    if (/refund|rembourse/.test(t)) return expenseCategory(key)
    return 'revenus'
  }
  if (/atm|retrait|cash/.test(t) || /\b(retrait|atm|cash withdrawal)\b/.test(key)) return 'autres'
  if (TO_PERSON.test(key)) return null
  return expenseCategory(key)
}

function expenseCategory(key: string): string | null {
  for (const [cat, re] of EXPENSE_RULES.slice(1)) if (re.test(key)) return cat
  return null
}
