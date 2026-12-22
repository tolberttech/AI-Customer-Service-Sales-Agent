import { LinkButton } from "@/components/app/ui";
import { TEMPLATES } from "@/server/ai/templates";
import { connection } from "next/server";
import { systemDb } from "@/server/db";

const CHAT: [who: "customer" | "ai", text: string][] = [
  ["customer", "Hi, do you deliver to Kumasi? I need a blender for my juice shop."],
  ["ai", "Yes, we deliver to Kumasi in 2 to 3 days. For a shop I'd look at a commercial model. How many cups do you make on a busy day?"],
  ["customer", "Around 80. What will it cost me?"],
  ["ai", "The 2L ProBlend at GH₵1,450 handles that comfortably. Shall I prepare a quotation with delivery included?"],
];

const WORK = [
  ["Answers from your documents", "Upload price lists, policies and FAQs, or point it at your website. It searches them before replying, and when the answer isn't there it says so and tells you what to add."],
  ["Sells without pushing", "It asks what the customer needs, recommends from your catalog at your prices, prepares quotations and drafts orders for your staff to confirm."],
  ["Hands over properly", "When someone is upset or asks for a person, the conversation lands in your team's inbox with a summary. The AI stays silent until you hand it back."],
  ["Remembers every enquiry", "Names, numbers and interests go straight into your customer list, scored and sorted, so nobody waits for a call that never comes."],
];

export default async function Home() {
  await connection(); // builds must not need a database
  const demo = await systemDb.agent.findFirst({ where: { enabled: true, workspace: { isDemo: true, status: "ACTIVE" } }, select: { publicKey: true } });
  return (
    <>
      <section className="border-b bg-card">
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 lg:grid-cols-[1.1fr_1fr] lg:py-24">
          <div>
            <h1 className="text-4xl leading-[1.08] font-semibold sm:text-5xl">Reply to every customer, even when the shop is closed</h1>
            <p className="mt-5 max-w-xl text-lg text-muted-foreground">An AI assistant for African businesses. It answers questions, recommends products and captures leads on your website and WhatsApp, using only the information you approve.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <LinkButton href="/register" size="lg" className="h-11 px-5 text-base">Start free</LinkButton>
              {demo && <LinkButton href={`/embed/${demo.publicKey}`} prefetch={false} target="_blank" variant="outline" size="lg" className="h-11 px-5 text-base">Chat with the demo shop</LinkButton>}
            </div>
            <p className="mt-4 text-sm text-muted-foreground">No card needed. Free plan available.</p>
          </div>
          <figure>
            <div className="rounded-2xl border bg-background p-4 sm:p-5">
              <ol className="space-y-3">
                {CHAT.map(([who, text]) => (
                  <li key={text} className={who === "customer" ? "flex justify-end" : "flex"}>
                    <p className={who === "customer" ? "max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-4 py-2.5 text-primary-foreground" : "max-w-[85%] rounded-2xl rounded-bl-sm border bg-card px-4 py-2.5"}><span className="sr-only">{who === "customer" ? "Customer: " : "Assistant: "}</span>{text}</p>
                  </li>
                ))}
              </ol>
            </div>
            <figcaption className="mt-3 text-center text-sm text-muted-foreground">Illustration of a typical conversation</figcaption>
          </figure>
        </div>
      </section>
      <section className="mx-auto max-w-6xl px-4 py-16 lg:py-20">
        <h2 className="max-w-2xl text-3xl font-semibold">Good service, on your terms</h2>
        <dl className="mt-10 grid gap-x-12 gap-y-10 md:grid-cols-2">
          {WORK.map(([t, d]) => <div key={t} className="border-t-2 border-primary pt-4"><dt className="font-heading text-lg font-semibold">{t}</dt><dd className="mt-2 text-muted-foreground">{d}</dd></div>)}
        </dl>
      </section>
      <section className="border-y bg-card">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 lg:grid-cols-[1fr_1.6fr]">
          <div><h2 className="text-3xl font-semibold">Start from your kind of business</h2><p className="mt-3 text-muted-foreground">Each template sets the tone, the questions to ask and the limits. You can change all of it.</p></div>
          <ul className="divide-y border-y">{TEMPLATES.map((t) => <li key={t.key} className="grid gap-1 py-3 sm:grid-cols-[230px_1fr]"><span className="font-medium">{t.name}</span><span className="text-muted-foreground">{t.description}</span></li>)}</ul>
        </div>
      </section>
      <section className="mx-auto max-w-6xl px-4 py-16">
        <h2 className="text-3xl font-semibold">Set up in three steps</h2>
        <ol className="mt-8 grid gap-8 md:grid-cols-3">
          {[["Tell it about your business", "Choose a template and add your documents, FAQs and products."], ["Try it yourself", "Ask it the questions your customers ask and fix anything that is missing."], ["Put it to work", "Paste one line into your website or connect your WhatsApp Business number."]].map(([t, d], i) => (
            <li key={t}><p className="font-heading text-3xl font-semibold text-primary">{i + 1}</p><h3 className="mt-2 text-lg font-semibold">{t}</h3><p className="mt-1 text-muted-foreground">{d}</p></li>
          ))}
        </ol>
        <LinkButton href="/register" size="lg" className="mt-10 h-11 px-5 text-base">Create your assistant</LinkButton>
      </section>
    </>
  );
}
