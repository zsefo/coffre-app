// Faux serveur Claude (API Messages) pour essayer l'assistant en local, sans clé ni coût : node scripts/fake-claude.cjs
// Il enchaîne des appels d'outils scriptés selon la question, puis rédige une réponse avec les vrais chiffres renvoyés.
const http = require('http')
const PORT = 9666
const log = []

const fmt = (n) => n.toLocaleString('fr-FR', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }) + ' €'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let seq = 0
const id = (p) => `${p}_fake${Date.now().toString(36)}${seq++}`

function lastToolUse(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role === 'assistant' && Array.isArray(m.content)) {
      const t = m.content.filter((b) => b.type === 'tool_use')
      if (t.length) return t[t.length - 1]
    }
  }
  return null
}
function question(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role !== 'user') continue
    const text = (typeof m.content === 'string' ? m.content : m.content.filter((b) => b.type === 'text').map((b) => b.text).join(' ')).trim()
    if (text && !text.startsWith('[Coffre]')) return text.toLowerCase()
  }
  return ''
}
function results(messages) {
  const last = messages[messages.length - 1]
  if (last.role !== 'user' || !Array.isArray(last.content)) return []
  return last.content.filter((b) => b.type === 'tool_result').map((b) => ({ id: b.tool_use_id, data: JSON.parse(typeof b.content === 'string' ? b.content : b.content[0].text) }))
}

/** Décide la suite : [blocs], stop_reason. */
function plan(body) {
  const msgs = body.messages
  const q = question(msgs)
  const res = results(msgs)
  const prev = lastToolUse(msgs)
  const last = msgs[msgs.length - 1]
  const tool = (name, input, text) => [[...(text ? [{ type: 'text', text }] : []), { type: 'tool_use', id: id('toolu'), name, input }], 'tool_use']
  const say = (text) => [[{ type: 'text', text }], 'end_turn']

  if (last.role === 'user' && !res.length) {
    const lastText = (Array.isArray(last.content) ? last.content.map((b) => b.text || '').join('') : last.content)
    if (lastText.startsWith('[Coffre] Rem a validé')) return say("C'est fait de ton côté, je vois que tu as validé. Le nouveau budget s'applique dès ce mois-ci.")
    if (/restos/.test(q) && /budget|monte|augment/.test(q)) return tool('detail_categorie', { categorie: 'restos' })
    if (/decrocho/.test(q)) return tool('operations', { categorie: 'decrocho', sens: 'depenses' })
    if (/abonnement/.test(q)) return tool('abonnements', {})
    if (/économ|econom/.test(q)) return tool('resume_mois', {})
    if (/retiens|objectif|épargn/.test(q)) return tool('noter', { texte: 'Veut mettre 100 € de côté chaque mois.' })
    if (/tenir|budget|où j|ou j|mois/.test(q)) return tool('evolution', {})
    return say("Je peux t'aider sur tes dépenses, ton budget, tes abonnements ou tes revenus. Qu'est-ce que tu veux savoir ?")
  }

  const r = res[0]?.data ?? {}
  switch (prev?.name) {
    case 'detail_categorie': {
      const spent = r.spent_eur ?? 0
      const budget = r.budget_eur ?? 0
      const avg = r.average_eur ?? spent
      const target = Math.max(Math.ceil(Math.max(avg, spent) / 10) * 10, budget + 10)
      return tool(
        'proposer_budget',
        { changements: [{ categorie: 'restos', montant: target }], raison: `Ta moyenne des derniers mois est de ${fmt(Math.round(avg))}.` },
        `Ce mois-ci tu en es à **${fmt(spent)}** en restos et sorties, pour un budget de ${fmt(budget)}. Sur les derniers mois, tu y mets en moyenne ${fmt(Math.round(avg))} : le budget actuel est trop serré pour être tenu.`,
      )
    }
    case 'proposer_budget':
      if (r.erreur && r.budgets_actuels) {
        // Refusé (dépasse les revenus) : on reprend la hausse en piochant là où il reste de la marge
        const raise = prev.input.changements[0]
        const before = r.budgets_actuels.find((k) => k.id === raise.categorie)
        const total = r.budgets_actuels.reduce((s, k) => s + k.budget_eur, 0)
        let need = Math.ceil(total - before.budget_eur + raise.montant - Math.max(r.revenus_eur, total))
        const cuts = []
        for (const k of r.budgets_actuels.filter((k) => k.id !== raise.categorie && k.budget_eur > k.depense_ce_mois_eur).sort((a, b) => (b.budget_eur - b.depense_ce_mois_eur) - (a.budget_eur - a.depense_ce_mois_eur))) {
          if (need <= 0) break
          const cut = Math.min(need, Math.floor((k.budget_eur - k.depense_ce_mois_eur) / 5) * 5)
          if (cut <= 0) continue
          cuts.push({ categorie: k.id, montant: k.budget_eur - cut, nom: k.nom, cut })
          need -= cut
        }
        // Pas assez de marge ailleurs : la hausse est réduite d'autant
        const montant = Math.max(before.budget_eur, raise.montant - Math.max(0, need))
        return tool(
          'proposer_budget',
          { changements: [{ categorie: raise.categorie, montant }, ...cuts.map(({ categorie, montant }) => ({ categorie, montant }))], raison: prev.input.raison },
          `Monter les restos à ${fmt(raise.montant)} te ferait dépasser tes revenus. Je te propose ${fmt(montant)}, en reprenant ${cuts.map((c) => `${fmt(c.cut)} sur ${c.nom.toLowerCase()}`).join(' et ')}, là où tu dépenses moins que prévu.`,
        )
      }
      return say(`Je te le propose ci-dessous. ${r.detail ?? ''} Valide si ça te va.`)
    case 'operations':
      return say(
        `Ce mois-ci, Decrocho t'a coûté **${fmt(Math.abs(r.somme_eur ?? 0))}** en ${r.trouvees ?? 0} paiement${(r.trouvees ?? 0) > 1 ? 's' : ''}.` +
          (r.operations?.length ? `\n\nLes plus gros :\n${r.operations.slice().sort((a, b) => a.montant_eur - b.montant_eur).slice(0, 3).map((o) => `- ${o.commercant ?? o.libelle} : ${fmt(Math.abs(o.montant_eur))}`).join('\n')}` : '') +
          `\n\nCe sont des frais du projet, je les garde à part de tes dépenses perso.`,
      )
    case 'abonnements': {
      const list = (r.abonnements ?? []).filter((a) => a.actif && !a.arrete_le).sort((a, b) => b.par_mois_eur - a.par_mois_eur)
      return say(
        `Tes abonnements actifs te coûtent **${fmt(r.total_par_mois_eur ?? 0)} par mois**, soit environ ${fmt(Math.round((r.total_par_mois_eur ?? 0) * 12))} sur l'année.\n\nLes plus chers :\n${list.slice(0, 4).map((a) => `- ${a.nom} : ${fmt(a.par_mois_eur)} par mois`).join('\n')}`,
      )
    }
    case 'resume_mois': {
      const cats = (r.categories ?? []).filter((k) => k.depense_eur > 0).sort((a, b) => b.depense_eur - a.depense_eur)
      const over = cats.filter((k) => k.budget_eur > 0 && k.depense_eur > k.budget_eur)
      return say(
        `Ce mois-ci tu as dépensé **${fmt(r.depenses_eur ?? 0)}** sur ${fmt(r.budget_total_eur ?? 0)} prévus.\n\nLà où ça part le plus :\n${cats.slice(0, 3).map((k) => `- ${k.nom} : ${fmt(k.depense_eur)}${k.budget_eur ? ` (budget ${fmt(k.budget_eur)})` : ''}`).join('\n')}` +
          (over.length ? `\n\n${over.map((k) => k.nom).join(' et ')} ${over.length > 1 ? 'dépassent' : 'dépasse'} déjà le budget : c'est là que tu as le plus de marge pour économiser.` : `\n\nPour l'instant tout est dans les clous, bravo.`),
      )
    }
    case 'evolution': {
      const est = r.estimation_fin_de_mois_eur
      const lim = r.limite_eur ?? 0
      return say(
        `Au ${r.jours_ecoules}e jour du mois, tu as dépensé **${fmt(r.depense_a_ce_jour_eur ?? 0)}**` +
          (r.mois_precedent_au_meme_jour_eur != null ? `, contre ${fmt(r.mois_precedent_au_meme_jour_eur)} le mois dernier au même moment.` : '.') +
          (est != null ? `\n\nÀ ce rythme, tu finirais vers **${fmt(Math.round(est))}** pour une limite de ${fmt(lim)} : ${est <= lim ? 'tu devrais tenir.' : `il faudrait lever le pied d'environ ${fmt(Math.round(est - lim))}.`}` : ''),
      )
    }
    case 'noter':
      return say("C'est noté : je m'en souviendrai dans nos prochaines conversations et j'en tiendrai compte dans mes conseils.")
  }
  return say('Voilà ce que je vois.')
}

function usage(body) {
  const n = JSON.stringify(body).length
  return { input_tokens: Math.round(n / 8), output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 4200 }
}

async function stream(res, body) {
  const [content, stop] = plan(body)
  log.push({ q: question(body.messages), stop, tools: content.filter((b) => b.type === 'tool_use').map((b) => b.name) })
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'request-id': id('req') })
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
  const u = usage(body)
  send('message_start', { message: { id: id('msg'), type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { ...u, output_tokens: 1 } } })
  await sleep(500)
  let out = 0
  for (const [i, b] of content.entries()) {
    if (b.type === 'text') {
      send('content_block_start', { index: i, content_block: { type: 'text', text: '' } })
      const words = b.text.match(/\S+\s*|\s+/g) ?? []
      for (let k = 0; k < words.length; k += 3) {
        send('content_block_delta', { index: i, delta: { type: 'text_delta', text: words.slice(k, k + 3).join('') } })
        await sleep(35)
      }
      out += Math.round(b.text.length / 4)
    } else {
      send('content_block_start', { index: i, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } })
      const json = JSON.stringify(b.input)
      for (let k = 0; k < json.length; k += 12) send('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: json.slice(k, k + 12) } })
      out += 40
    }
    send('content_block_stop', { index: i })
  }
  send('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: out + 120 } })
  send('message_stop', {})
  res.end()
}

http
  .createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', async () => {
      const key = (req.headers['x-api-key'] || '') + (req.headers.authorization || '')
      if (String(key).includes('mauvaise')) {
        res.writeHead(401, { 'content-type': 'application/json' })
        return res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }))
      }
      if (req.method === 'GET' && req.url.startsWith('/v1/models/')) {
        const m = decodeURIComponent(req.url.split('/')[3].split('?')[0])
        res.writeHead(200, { 'content-type': 'application/json' })
        return res.end(JSON.stringify({ id: m, type: 'model', display_name: m, created_at: '2026-10-01T00:00:00Z' }))
      }
      if (req.method === 'GET' && req.url === '/log') {
        res.writeHead(200, { 'content-type': 'application/json' })
        return res.end(JSON.stringify(log, null, 1))
      }
      if (req.method === 'POST' && req.url.startsWith('/v1/messages')) {
        const body = JSON.parse(raw)
        if (body.stream) return stream(res, body)
        // Mot du jour (sans flux)
        log.push({ daily: true, model: body.model })
        const facts = JSON.parse(body.messages[0].content)
        const text = `Tu en es à ${fmt(facts.depenses_du_mois_eur)} sur ${fmt(facts.limite_du_mois_eur)} ce mois-ci` + (facts.estimation_fin_de_mois_eur ? `, et tu finirais vers ${fmt(Math.round(facts.estimation_fin_de_mois_eur))} à ce rythme.` : '.')
        res.writeHead(200, { 'content-type': 'application/json' })
        return res.end(JSON.stringify({ id: id('msg'), type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 900, output_tokens: 60, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } }))
      }
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'not found' } }))
    })
  })
  .listen(PORT, '127.0.0.1', () => console.log('faux Claude sur', PORT))
