import "dotenv/config";
import { randomInt } from "node:crypto";
import { getAuth } from "../src/server/auth";
import { randomToken } from "../src/server/crypto";
import { rescoreLead } from "../src/server/crm";
import { systemDb } from "../src/server/db";
import { processSource } from "../src/server/knowledge/ingest";
import { seed } from "../prisma/seed";

/**
 * Creates one clearly labelled demo workspace (isDemo). It is excluded from platform totals, its
 * dashboard carries a permanent banner, and nothing in it is mixed with real businesses.
 */
const SLUG = "demo-shop";
const EMAIL = "demo@example.com";

const KNOWLEDGE = [
  ["delivery", "Delivery", "We deliver across Accra the next working day for GHS 25. Kumasi and Takoradi take two to three working days and cost GHS 45. Orders above GHS 500 are delivered free in Accra."],
  ["policies", "Returns and refunds", "Unworn items with tags can be returned within 7 days for an exchange or refund. Refunds are paid to the original payment method within 5 working days after we receive the item. Earrings cannot be returned."],
  ["payment", "Payment", "Pay with MTN MoMo, Telecel Cash, card, or cash on delivery in Accra."],
  ["faq", "Can you sew to my size?", "Yes. Custom sizing takes 5 to 7 working days and adds GHS 60 to the price. We need your bust, waist, hip and height measurements."],
] as const;
const PRODUCTS = [
  ["Ankara Wrap Dress", "Dresses", 32000, 12, "Knee-length wrap dress in wax print cotton. Sizes 8 to 18."],
  ["Kente Print Shirt", "Shirts", 21000, 20, "Short-sleeved cotton shirt with a kente print. Sizes S to XXL."],
  ["Linen Kaftan", "Dresses", 45000, 6, "Loose linen kaftan for warm evenings. One size."],
  ["Beaded Necklace", "Accessories", 9000, 35, "Handmade glass bead necklace from Krobo."],
  ["Leather Sandals", "Shoes", 18000, 0, "Hand-stitched leather sandals. Sizes 37 to 45."],
] as const;
const PEOPLE = ["Ama Serwaa", "Kojo Antwi", "Efua Sarpong", "Yaw Boateng", "Akosua Darko", "Kwabena Osei", "Adjoa Asante", "Kofi Addo", "Abena Ofori", "Nii Lartey", "Esi Quaye", "Fiifi Eshun"];
const CHATS = [
  ["delivery cost", "How much is delivery to Kumasi?", "Delivery to Kumasi costs GHS 45 and takes two to three working days.", false],
  ["custom sizing", "Can you sew the wrap dress to my size?", "Yes. Custom sizing takes 5 to 7 working days and adds GHS 60. Could you share your measurements?", false],
  ["product price", "How much is the kente print shirt?", "The Kente Print Shirt is GHS 210. Which size do you need?", false],
  ["late delivery", "My order is three days late and nobody is answering.", "I'm sorry about the delay. I'm passing this to our team so someone can check your order now.", true],
  ["returns", "Can I return a dress that doesn't fit?", "Yes, unworn items with tags can be returned within 7 days for an exchange or refund.", false],
] as const;
const STAGES = ["NEW", "CONTACTED", "INTERESTED", "QUALIFIED", "NEGOTIATION", "CONVERTED"] as const;

async function main() {
  await seed();
  if (await systemDb.workspace.findUnique({ where: { slug: SLUG } })) return console.log(`The demo already exists at /app/${SLUG}. Delete it in Settings to recreate it.`);
  let user = await systemDb.user.findUnique({ where: { email: EMAIL } });
  const password = process.env.DEMO_PASSWORD ?? randomToken(12);
  if (!user) {
    await getAuth().api.signUpEmail({ body: { name: "Demo Owner", email: EMAIL, password } });
    user = await systemDb.user.update({ where: { email: EMAIL }, data: { emailVerified: true } });
    console.log(`Demo sign-in: ${EMAIL} / ${password}`);
  }
  const ws = await systemDb.workspace.create({
    data: {
      slug: SLUG, name: "Adinkra Styles (demo)", isDemo: true, industry: "retail", country: "GH", currency: "GHS", timezone: "Africa/Accra", onboardedAt: new Date(),
      about: "A demo clothing shop in Accra selling African print clothing and accessories.",
      hours: Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat"].map((d) => [d, ["08:00", "18:00"]])),
      memberships: { create: { userId: user.id, role: "OWNER" } },
      subscription: { create: { planCode: "business", status: "ACTIVE", limitOverrides: { conversations: 2000, aiReplies: 5000 } } },
      agents: { create: { publicKey: `demo-${randomToken(9)}`, name: "Adwoa", template: "retail", welcomeMessage: "Hello! This is a demo shop. Ask me about clothes, prices or delivery.", salesInstructions: "Ask about budget and use before recommending.", escalation: { keywords: [], maxUnanswered: 2, onComplaint: true }, widget: { color: "#0b6b4f", position: "right" } } },
    },
    include: { agents: true },
  });
  const workspaceId = ws.id;
  const agent = ws.agents[0];
  for (const [category, title, content] of KNOWLEDGE) {
    const s = await systemDb.knowledgeSource.create({ data: { workspaceId, type: category === "faq" ? "FAQ" : "TEXT", category, title, content } });
    await processSource(s.id);
  }
  const products = await Promise.all(PRODUCTS.map(([name, category, priceMinor, stock, description]) => systemDb.product.create({ data: { workspaceId, name, category, priceMinor, stock, description, currency: "GHS" } })));

  for (let i = 0; i < 48; i++) {
    const name = `${PEOPLE[i % 12].split(" ")[0]} ${PEOPLE[(i * 5 + Math.floor(i / 12)) % 12].split(" ")[1]}`;
    const at = new Date(Date.now() - (i * 13 + randomInt(10)) * 36e5);
    const [topic, question, answer, complaint] = CHATS[i % CHATS.length];
    const later = (s: number) => new Date(at.getTime() + s * 1000);
    const contact = await systemDb.contact.create({ data: { workspaceId, name, phone: `+23300000${String(1000 + i)}`, source: "website", createdAt: at, marketingConsent: i % 4 === 0 } });
    const conversation = await systemDb.conversation.create({
      data: {
        workspaceId, agentId: agent.id, contactId: contact.id, status: complaint ? (i < 10 ? "WAITING" : "RESOLVED") : i < 6 ? "AI" : "RESOLVED", topic, isComplaint: complaint, sentiment: complaint ? "negative" : "neutral",
        intent: i % 3 ? "medium" : "high", handoverReason: complaint ? "Late order" : null, handoverAt: complaint ? later(8) : null, rating: i % 5 === 0 ? 4 : i % 7 === 0 ? 5 : null, unread: i < 4,
        summary: `Sample conversation about ${topic}.`, createdAt: at, lastCustomerAt: at, lastMessageAt: later(6), resolvedAt: i >= 6 && !complaint ? later(3600) : null,
        messages: { create: [{ workspaceId, role: "CUSTOMER", content: question, createdAt: at }, { workspaceId, role: "AI", content: answer, model: "demo:sample", latencyMs: 2000 + randomInt(3000), answered: true, createdAt: later(6) }] },
      },
    });
    if (i % 2 === 0) {
      const p = products[i % products.length];
      const stage = STAGES[(i / 2) % STAGES.length];
      const lead = await systemDb.lead.create({ data: { workspaceId, contactId: contact.id, conversationId: conversation.id, agentId: agent.id, title: p.name, stage, currency: "GHS", valueMinor: p.priceMinor!, aiGenerated: true, createdAt: at, convertedAt: stage === "CONVERTED" ? later(86_400) : null } });
      await rescoreLead(lead.id);
      if (i % 6 === 0 || stage === "CONVERTED") {
        const unitMinor = Number(p.priceMinor);
        const paid = stage === "CONVERTED";
        await systemDb.order.create({ data: { workspaceId, contactId: contact.id, conversationId: conversation.id, number: `ORD-${200000 + i}`, currency: "GHS", totalMinor: unitMinor, status: paid ? "PAID" : "DRAFT", paidAt: paid ? later(86_400) : null, createdAt: later(60), aiAssisted: true, deliveryAddress: "Sample address, Accra", items: [{ productId: p.id, name: p.name, quantity: 1, unitMinor, totalMinor: unitMinor }] } });
      }
    }
  }
  console.log(`Demo ready: /app/${SLUG} and /embed/${agent.publicKey}`);
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
