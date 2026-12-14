// Hulotte · lecture des photos par l'IA (Cloudflare Worker)
// La clé Anthropic n'est jamais dans ce fichier : elle est rangée dans Cloudflare,
// comme secret nommé ANTHROPIC_API_KEY.

const ORIGINES = ['https://hulotte-app.fr', 'https://www.hulotte-app.fr'];

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ORIGINES.includes(origin) ? origin : ORIGINES[0],
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin',
    };
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'POST' || !ORIGINES.includes(origin)) return json({ error: 'interdit' }, 403);
    if (!env.ANTHROPIC_API_KEY) return json({ error: 'cle_absente' }, 500);

    let b;
    try { b = await req.json(); } catch { return json({ error: 'requete' }, 400); }
    const image = String(b.image || '');
    if (!image || image.length > 5_000_000) return json({ error: 'image' }, 400);
    const mime = ['image/jpeg', 'image/png', 'image/webp'].includes(b.mime) ? b.mime : 'image/jpeg';
    const today = /^\d{4}-\d{2}-\d{2}$/.test(b.today || '') ? b.today : new Date().toISOString().slice(0, 10);
    const kids = (Array.isArray(b.kids) ? b.kids : []).map(String).slice(0, 8).join(', ') || 'non renseignés';
    const hint = b.hint === 'ticket' ? 'ticket' : b.hint === 'note' ? 'note' : '';

    const consigne = `Tu es Hulotte, l'assistant d'une famille. Aujourd'hui : ${today}. Enfants de la famille : ${kids}.
Voici une photo ou une capture d'écran envoyée par un parent : mot de l'école (souvent écrit à la main), cahier de liaison, affiche, message WhatsApp, Pronote, e-mail, ticket de caisse, facture ou capture de paiement.
${hint === 'ticket' ? "Le parent l'a envoyée depuis l'onglet Dépenses : traite-la comme une dépense." : ''}
Lis tout, y compris l'écriture manuscrite. Déduis l'année à partir d'aujourd'hui.
Mets-toi à la place d'un parent pressé : il veut savoir en une phrase ce qui se passe, quand, pour quel enfant, quoi préparer et combien payer.
Réponds UNIQUEMENT avec du JSON, sans texte autour :
- pour un mot, un message ou une affiche : {"kind":"events","summary":"une ou deux phrases simples qui résument le mot","events":[{"title":"titre court et clair (ex. Sortie au musée des Beaux-Arts, Réunion parents-profs)","date":"AAAA-MM-JJ","time":"HH:MM ou vide","place":"lieu ou vide","child":"prénom ou vide","prepare":["chose à préparer ou à apporter"]}],"expenses":[{"label":"ce qu'il faut payer (ex. Sortie au musée · participation)","amount":nombre en euros,"child":"prénom ou vide"}]}
  Une date limite (rendre un papier, payer) devient son propre événement, avec un titre qui dit l'action (ex. Rendre l'autorisation signée).
  Mets dans expenses chaque somme à payer ou à donner mentionnée (participation, atelier, cantine, photos de classe…). Sinon "expenses":[].
- pour un ticket, une facture ou un paiement : {"kind":"expense","expense":{"label":"description courte (ex. Pharmacie, Chaussures de sport)","amount":nombre en euros TTC,"date":"AAAA-MM-JJ ou vide","child":"prénom ou vide"}}
- si rien n'est exploitable : {"kind":"none","text":"ce que tu as lu"}`;

    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: env.MODEL || 'claude-haiku-5-5',
        max_tokens: 1200,
        messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: mime, data: image } },
          { type: 'text', text: consigne },
        ] }],
      }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return json({ error: 'ia', detail: d?.error?.type || r.status }, 502);
    const text = (d.content || []).map((c) => c.text || '').join('');
    const m = text.match(/\{[\s\S]*\}/);
    try { return json(m ? JSON.parse(m[0]) : { kind: 'none', text }); } catch { return json({ kind: 'none', text }); }
  },
};
