/**
 * Les enseignes reconnues, pour afficher leur vrai logo.
 * - `icon` : le logo vectoriel fourni par simple-icons (dans l'app, aucune requête) ;
 * - `domain` : sinon, l'icône du site, récupérée par le Worker (/api/logo/:domain).
 * Le premier qui correspond gagne (« uber eats » avant « uber »).
 */
export interface Brand {
  id: string
  match: RegExp
  icon?: string
  domain?: string
}

export const BRANDS: Brand[] = [
  // Repas
  { id: 'ubereats', match: /\buber ?eats\b/, icon: 'ubereats' },
  { id: 'deliveroo', match: /\bdeliveroo\b/, icon: 'deliveroo' },
  { id: 'justeat', match: /\bjust ?eat\b/, domain: 'just-eat.fr' },
  { id: 'mcdonalds', match: /\b(mc ?donald|mcdo)/, icon: 'mcdonalds' },
  { id: 'kfc', match: /\bkfc\b/, icon: 'kfc' },
  { id: 'burgerking', match: /\bburger king\b/, icon: 'burgerking' },
  { id: 'starbucks', match: /\bstarbucks\b/, icon: 'starbucks' },
  { id: 'otacos', match: /\bo ?tacos\b/, domain: 'o-tacos.com' },
  { id: 'dominos', match: /\bdomino ?s?\b/, domain: 'dominos.fr' },
  { id: 'subway', match: /\bsubway\b/, domain: 'subway.com' },
  { id: 'fiveguys', match: /\bfive guys\b/, domain: 'fiveguys.fr' },
  { id: 'paul', match: /^paul( \d+)?$/, domain: 'paul.fr' },
  { id: 'columbus', match: /\bcolumbus cafe\b/, domain: 'columbuscafe.com' },
  // Courses
  { id: 'lidl', match: /\blidl\b/, icon: 'lidl' },
  { id: 'carrefour', match: /\bcarrefour\b/, icon: 'carrefour' },
  { id: 'intermarche', match: /\bintermarche\b/, icon: 'intermarche' },
  { id: 'auchan', match: /\bauchan\b/, icon: 'auchan' },
  { id: 'monoprix', match: /\bmonoprix\b/, icon: 'monoprix' },
  { id: 'franprix', match: /\bfranprix\b/, icon: 'franprix' },
  { id: 'leclerc', match: /\b(e ?leclerc|leclerc)\b/, domain: 'e.leclerc' },
  { id: 'aldi', match: /\baldi\b/, domain: 'aldi.fr' },
  { id: 'casino', match: /\b(geant )?casino\b/, domain: 'casino.fr' },
  { id: 'systemeu', match: /\b(super u|hyper u|u express|systeme u)\b/, domain: 'magasins-u.com' },
  { id: 'picard', match: /\bpicard\b/, domain: 'picard.fr' },
  { id: 'netto', match: /\bnetto\b/, domain: 'netto.fr' },
  { id: 'grandfrais', match: /\bgrand frais\b/, domain: 'grandfrais.com' },
  { id: 'biocoop', match: /\bbiocoop\b/, domain: 'biocoop.fr' },
  // Abonnements et services
  { id: 'claude', match: /\b(claude|anthropic)\b/, icon: 'claude' },
  { id: 'openai', match: /\b(openai|chatgpt)\b/, domain: 'openai.com' },
  { id: 'n8n', match: /\bn8n\b/, icon: 'n8n' },
  { id: 'elevenlabs', match: /\beleven ?labs\b/, icon: 'elevenlabs' },
  { id: 'twilio', match: /\btwilio\b/, domain: 'twilio.com' },
  { id: 'ovh', match: /\bovh/, icon: 'ovh' },
  { id: 'cloudflare', match: /\bcloudflare\b/, icon: 'cloudflare' },
  { id: 'github', match: /\bgithub\b/, icon: 'github' },
  { id: 'notion', match: /\bnotion\b/, icon: 'notion' },
  { id: 'canva', match: /\bcanva\b/, domain: 'canva.com' },
  { id: 'paddle', match: /\bpaddle\b/, icon: 'paddle' },
  { id: 'spotify', match: /\bspotify\b/, icon: 'spotify' },
  { id: 'netflix', match: /\bnetflix\b/, icon: 'netflix' },
  { id: 'deezer', match: /\bdeezer\b/, icon: 'deezer' },
  { id: 'youtube', match: /\byoutube\b/, icon: 'youtube' },
  { id: 'disney', match: /\bdisney/, domain: 'disneyplus.com' },
  { id: 'primevideo', match: /\bprime video\b/, domain: 'primevideo.com' },
  { id: 'apple', match: /\b(apple|itunes|icloud)\b/, icon: 'apple' },
  { id: 'google', match: /\bgoogle\b/, icon: 'google' },
  { id: 'sfr', match: /\bsfr\b/, domain: 'sfr.fr' },
  { id: 'free', match: /\bfree (mobile|telecom)\b/, domain: 'free.fr' },
  { id: 'orange', match: /^orange\b/, icon: 'orange' },
  { id: 'bouygues', match: /\bbouygues\b/, domain: 'bouyguestelecom.fr' },
  { id: 'tryhackme', match: /\btryhackme\b/, icon: 'tryhackme' },
  { id: 'isc2', match: /\bisc ?2\b/, domain: 'isc2.org' },
  { id: 'urssaf', match: /\burssaf\b/, domain: 'urssaf.fr' },
  { id: 'inpi', match: /\binpi\b/, domain: 'inpi.fr' },
  // Shopping
  { id: 'amazon', match: /\b(amazon|amzn)/, domain: 'amazon.fr' },
  { id: 'temu', match: /\btemu\b/, domain: 'temu.com' },
  { id: 'aliexpress', match: /\baliexpress\b/, icon: 'aliexpress' },
  { id: 'shein', match: /\bshein\b/, domain: 'shein.com' },
  { id: 'vinted', match: /\bvinted\b/, icon: 'vinted' },
  { id: 'leboncoin', match: /\bleboncoin\b/, domain: 'leboncoin.fr' },
  { id: 'ikea', match: /\bikea\b/, icon: 'ikea' },
  { id: 'castorama', match: /\bcastorama\b/, icon: 'castorama' },
  { id: 'leroymerlin', match: /\bleroy merlin\b/, icon: 'leroymerlin' },
  { id: 'fnac', match: /\bfnac\b/, icon: 'fnac' },
  { id: 'decathlon', match: /\bdecathlon\b/, domain: 'decathlon.fr' },
  { id: 'action', match: /^action\b/, domain: 'action.com' },
  { id: 'zara', match: /\bzara\b/, icon: 'zara' },
  { id: 'hm', match: /^(h ?& ?m|h m)\b/, domain: 'hm.com' },
  { id: 'primark', match: /\bprimark\b/, domain: 'primark.com' },
  { id: 'bershka', match: /\bbershka\b/, domain: 'bershka.com' },
  { id: 'sephora', match: /\bsephora\b/, domain: 'sephora.fr' },
  { id: 'kiko', match: /\bkiko\b/, domain: 'kikocosmetics.com' },
  { id: 'lush', match: /^lush\b/, domain: 'lush.com' },
  { id: 'paypal', match: /\bpaypal\b/, icon: 'paypal' },
  // Animaux
  { id: 'zooplus', match: /\bzooplus\b/, domain: 'zooplus.fr' },
  { id: 'maxizoo', match: /\bmaxi ?zoo\b/, domain: 'maxizoo.fr' },
  // Loisirs
  { id: 'steam', match: /\b(steam|valve)\b/, icon: 'steam' },
  { id: 'playstation', match: /\b(playstation|psn|sony interactive)\b/, icon: 'playstation' },
  { id: 'epicgames', match: /\bepic games\b/, icon: 'epicgames' },
  { id: 'twitch', match: /\btwitch\b/, icon: 'twitch' },
  { id: 'discord', match: /\bdiscord\b/, icon: 'discord' },
  { id: 'g2a', match: /\bg2a\b/, icon: 'g2a' },
  { id: 'pathe', match: /\bpathe\b/, domain: 'pathe.fr' },
  { id: 'ugc', match: /\bugc\b/, domain: 'ugc.fr' },
  { id: 'shotgun', match: /\bshotgun\b/, domain: 'shotgun.live' },
  { id: 'helloasso', match: /\bhelloasso\b/, domain: 'helloasso.com' },
  // Transport
  { id: 'uber', match: /\buber\b/, icon: 'uber' },
  { id: 'bolt', match: /^bolt\b/, domain: 'bolt.eu' },
  { id: 'sncf', match: /\b(sncf|ouigo|tgv)\b/, icon: 'sncf' },
  { id: 'trainline', match: /\btrainline\b/, domain: 'thetrainline.com' },
  { id: 'blablacar', match: /\bblablacar\b/, domain: 'blablacar.fr' },
  { id: 'flixbus', match: /\bflixbus\b/, domain: 'flixbus.fr' },
  { id: 'ryanair', match: /\bryanair\b/, icon: 'ryanair' },
  { id: 'easyjet', match: /\beasyjet\b/, icon: 'easyjet' },
  { id: 'airbnb', match: /\bairbnb\b/, icon: 'airbnb' },
  { id: 'shell', match: /\bshell\b/, icon: 'shell' },
  { id: 'total', match: /\btotal ?energies\b|^total\b/, domain: 'totalenergies.fr' },
  { id: 'esso', match: /\besso\b/, domain: 'esso.fr' },
  { id: 'lime', match: /^lime\b/, domain: 'li.me' },
  { id: 'ampmetropole', match: /\b(metropole aix marseille|rtm|lepilote)\b/, domain: 'ampmetropole.fr' },
  // Revenus
  { id: 'caf', match: /\bcaf\b|allocations? familiales/, domain: 'caf.fr' },
  { id: 'cpam', match: /\b(cpam|ameli|assurance maladie)\b/, domain: 'ameli.fr' },
  { id: 'francetravail', match: /\b(france travail|pole emploi)\b/, domain: 'francetravail.fr' },
  { id: 'doctolib', match: /\bdoctolib\b/, domain: 'doctolib.fr' },
]

/** Minuscules, sans accents, que des lettres et des chiffres. */
export const brandKey = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' & ')
    .replace(/[^a-z0-9&]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

export function brandOf(name: string | null | undefined): Brand | null {
  if (!name) return null
  const key = brandKey(name)
  return BRANDS.find((b) => b.match.test(key)) ?? null
}

/** Les seuls sites dont le Worker accepte d'aller chercher l'icône. */
export const LOGO_DOMAINS = new Set(BRANDS.flatMap((b) => (b.domain ? [b.domain] : [])))
