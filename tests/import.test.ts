import { describe, expect, it } from 'vitest'
import { autoCategory } from '../worker/categorize'
import { CsvFormatError, parseCsv, parseRevolutCsv } from '../worker/revolut-csv'

const EN = `Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance
CARD_PAYMENT,Current,2026-11-03 12:01:10,2026-11-04 08:00:00,Lidl,-23.14,0.00,EUR,COMPLETED,180.20
CARD_PAYMENT,Current,2026-11-05 20:15:00,2026-11-06 09:00:00,Uber Eats,-17.90,0.00,EUR,COMPLETED,162.30
TRANSFER,Current,2026-11-07 10:00:00,2026-11-07 10:00:01,Payment from Papa,50.00,0.00,EUR,COMPLETED,212.30
CARD_PAYMENT,Current,2026-11-08 11:00:00,,Temu,-12.99,0.00,EUR,PENDING,199.31
CARD_PAYMENT,Current,2026-11-09 11:00:00,2026-11-09 11:00:00,Amazon,-30.00,0.00,EUR,REVERTED,199.31
TRANSFER,Savings,2026-11-10 09:00:00,2026-11-10 09:00:00,From EUR Current,20.00,0.00,EUR,COMPLETED,20.00
CARD_PAYMENT,Current,2026-11-11 09:00:00,2026-11-11 09:00:00,"Boulangerie ""Chez Paul"", Paris",-3.40,0.00,EUR,COMPLETED,195.91
CARD_PAYMENT,Current,2026-11-12 09:00:00,2026-11-12 09:00:00,Steam,-9.99,0.00,USD,COMPLETED,185.92
ATM,Current,2026-11-13 09:00:00,2026-11-13 09:00:00,Cash withdrawal,-20.00,1.00,EUR,COMPLETED,164.92
`

const FR = `Type;Produit;Date de début;Date de fin;Description;Montant;Frais;Devise;État;Solde
Paiement par carte;Courant;03/11/2026 12:01;04/11/2026 08:00;Zooplus;-22,49;0,00;EUR;TERMINÉ;180,20
Virement;Courant;05/11/2026 10:00;05/11/2026 10:00;CAF;199,00;0,00;EUR;TERMINÉ;379,20
`

describe('parseCsv', () => {
  it('gère les guillemets, les virgules et les "" dans un champ', () => {
    const t = parseCsv('a,b\n1,"x, ""y"""\r\n')
    expect(t).toEqual([
      ['a', 'b'],
      ['1', 'x, "y"'],
    ])
  })
})

describe('parseRevolutCsv', () => {
  it('lit un relevé en anglais et ignore annulé, épargne et autre devise', async () => {
    const { rows, skipped } = await parseRevolutCsv(EN)
    expect(rows.map((r) => r.label)).toEqual([
      'Lidl',
      'Uber Eats',
      'Payment from Papa',
      'Temu',
      'Boulangerie "Chez Paul", Paris',
      'Cash withdrawal',
    ])
    expect(skipped).toBe(3)
    expect(rows[0]).toMatchObject({ booked_at: '2026-11-04', amount_cents: -2314, status: 'booked' })
    expect(rows[3]).toMatchObject({ booked_at: '2026-11-08', status: 'pending' })
    // Les frais s'ajoutent à la dépense
    expect(rows[5].amount_cents).toBe(-2100)
  })

  it('lit un relevé en français (point-virgule, virgule décimale, dates JJ/MM/AAAA)', async () => {
    const { rows } = await parseRevolutCsv(FR)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ label: 'Zooplus', booked_at: '2026-11-04', amount_cents: -2249 })
    expect(rows[1]).toMatchObject({ label: 'CAF', amount_cents: 19900 })
  })

  it('donne le même identifiant à la même opération (pas de doublon en réimportant)', async () => {
    const a = await parseRevolutCsv(EN)
    const b = await parseRevolutCsv(EN)
    expect(a.rows.map((r) => r.external_id)).toEqual(b.rows.map((r) => r.external_id))
    expect(new Set(a.rows.map((r) => r.external_id)).size).toBe(a.rows.length)
  })

  it('refuse un fichier qui ne ressemble pas à un relevé', async () => {
    await expect(parseRevolutCsv('nom,prenom\nA,B\n')).rejects.toBeInstanceOf(CsvFormatError)
  })
})

// Relevé de compte complet (format exporté par l'app Revolut en français)
const STATEMENT = `"Comptes courants Récapitulatifs",,,,,,,,,,
"Compte personnel (EUR)",,,,,,,,,,
"Solde moyen T1 2026","52,80€","Solde d'ouverture","38,12€",,,,,,,
---------,,,,,,,,,,
"Comptes courants Relevés de transactions",,,,,,,,,,
"Compte personnel (EUR)",,,,,,,,,,
"Relevé des transactions",,,,,,,,,,
Date,Description,Catégorie,"Argent entrant/sortant",Solde,"Impôt retenu","Autres taxes",Frais,,,
"1 janv. 2026","Virement de : PAPA",Autres,"100,00€","138,12€","0,00€","0,00€","0,00€",,,
"1 janv. 2026","À EUR Compte d'épargne",Autres,"-100,00€","38,12€","0,00€","0,00€","0,00€",,,
"2 janv. 2026","Uber Eats",Commerçant,"-15,95€","22,17€","0,00€","0,00€","0,00€",,,
"2 janv. 2026","Uber Eats",Commerçant,"-15,95€","6,22€","0,00€","0,00€","0,00€",,,
"3 févr. 2026","McDonald&#39;s",Commerçant,"-1 205,55€","1 000,00€","0,00€","0,00€","0,00€",,,
"4 août 2026","Retrait d'espèces à Aix",DAB,"-20,00€","980,00€","0,00€","0,00€","0,00€",,,
Total,,,"16,67€",,"0,00€","0,00€","0,18€",,,
---------,,,,,,,,,,
"Comptes épargne Transaction Statements",,,,,,,,,,
"Épargne  (EUR)",,,,,,,,,,
"Relevé de transaction (reçu d'intérêts uniquement)",,,,,,,,,,
Date,Description,"Gross rate","Gross interest","Impôts retenus","Other taxes",Fees,"Net interest",,,
01/01/2026,"Intérêts nets versés","1%","0,01€","0,00€","0,00€","0,00€","0,01€",,,
`

describe('relevé de compte complet', () => {
  it('ne lit que les opérations du compte courant', async () => {
    const { rows } = await parseRevolutCsv(STATEMENT)
    expect(rows.map((r) => [r.booked_at, r.label, r.amount_cents, r.type])).toEqual([
      ['2026-01-01', 'Virement de : PAPA', 10000, 'TRANSFER'],
      ['2026-01-01', "À EUR Compte d'épargne", -10000, 'TRANSFER'],
      ['2026-01-02', 'Uber Eats', -1595, 'CARD_PAYMENT'],
      ['2026-01-02', 'Uber Eats', -1595, 'CARD_PAYMENT'],
      ['2026-02-03', "McDonald's", -120555, 'CARD_PAYMENT'],
      ['2026-08-04', "Retrait d'espèces à Aix", -2000, 'ATM'],
    ])
  })

  it('distingue deux achats identiques le même jour grâce au solde', async () => {
    const { rows } = await parseRevolutCsv(STATEMENT)
    expect(rows[2].external_id).not.toBe(rows[3].external_id)
  })

  it('classe épargne, revenus et retraits', async () => {
    const { rows } = await parseRevolutCsv(STATEMENT)
    const cats = rows.map((r) => autoCategory({ merchant: r.label, label: r.label, amount_cents: r.amount_cents, type: r.type }))
    expect(cats).toEqual(['revenus', 'virements', 'restos', 'restos', 'restos', 'autres'])
  })
})

describe('autoCategory', () => {
  const cat = (label: string, euros: number, type = 'CARD_PAYMENT') =>
    autoCategory({ merchant: label, label, amount_cents: Math.round(euros * 100), type })

  it('classe les commerçants courants', () => {
    expect(cat('Lidl', -23)).toBe('courses')
    expect(cat('Carrefour City', -12)).toBe('courses')
    expect(cat('Uber Eats', -18)).toBe('restos')
    expect(cat('Uber', -12)).toBe('transport')
    expect(cat("McDonald's", -9)).toBe('restos')
    expect(cat('Temu', -13)).toBe('shopping')
    expect(cat('AliExpress', -8)).toBe('shopping')
    expect(cat('Amazon Prime', -6.99)).toBe('abonnements')
    expect(cat('Amazon', -30)).toBe('shopping')
    expect(cat('Claude.ai subscription', -23)).toBe('abonnements')
    expect(cat('SFR', -24.98)).toBe('abonnements')
    expect(cat('Pharmacie du Centre', -7)).toBe('sante')
    expect(cat('Steam', -10)).toBe('loisirs')
    expect(cat('Métropole Aix-Marseille-Provence', -8)).toBe('transport')
    expect(cat('ALIMENTATION AUTOMATIQUE AL AU', -1.5)).toBe('restos')
    expect(cat('Intermarché', -12)).toBe('courses')
    expect(cat('Tabac Forbin', -14)).toBe('autres')
    expect(cat('Urssaf', -46)).toBe('decrocho')
  })

  it('reconnaît les dépenses de Choom et de Decrocho', () => {
    expect(cat('Zooplus', -22)).toBe('choom')
    expect(cat('Maxi Zoo', -10)).toBe('choom')
    expect(cat('Paddle.net* n8n', -28.8)).toBe('decrocho')
    expect(cat('ElevenLabs', -6.66)).toBe('decrocho')
    expect(cat('Twilio', -1.22)).toBe('decrocho')
  })

  it("range l'argent qui rentre, les remboursements et les mouvements internes", () => {
    expect(cat('Payment from Papa', 50, 'TRANSFER')).toBe('revenus')
    expect(cat('CAF', 199, 'TRANSFER')).toBe('revenus')
    expect(cat('Amazon', 30, 'CARD_REFUND')).toBe('shopping')
    expect(cat('To EUR Pocket', -20, 'TRANSFER')).toBe('virements')
    expect(cat('Exchanged to USD', -10, 'EXCHANGE')).toBe('virements')
  })

  it('laisse « À classer » ce qu’on ne peut pas deviner', () => {
    expect(cat('To Paul Martin', -20, 'TRANSFER')).toBeNull()
    expect(cat('XYZ SARL', -15)).toBeNull()
  })
})
