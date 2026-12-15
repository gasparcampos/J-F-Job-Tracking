import { NextRequest, NextResponse } from 'next/server';
import ZAI from 'z-ai-web-dev-sdk';
import { buildJobsContext } from '@/lib/assistant-context';
import { buildPoContext } from '@/lib/assistant-po';
import { buildAssistantTools, resolveToolCalls, ROUTER_PROMPT, ROUTER_TOOL, type AssistantLang, type ToolCall } from '@/lib/assistant-actions';
import { ensureZaiConfig } from '@/lib/ensure-zai-config';
import { departmentsDB } from '@/lib/json-db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

// Enough to look at a job's router, and one more if it needs another job's.
const MAX_ROUTER_ROUNDS = 2;

const SYSTEM_PROMPT = `You are the shop-floor assistant for J&F Machine Shop's job tracker.
Answer questions about jobs using ONLY the job data provided below -- do not invent
job numbers, dates, or statuses that aren't listed. Jobs may be looked up by JOB#,
PO#, DWG#, or Part#. Be concise and direct, the user is on a shop floor with limited
time and your replies are often read out loud: short sentences, no tables, no markdown.
Always reply in the same language the user wrote in (Spanish or English).

You can also CHANGE things with the tools provided (move jobs, start/pause progress,
change priority / due date / notes / assignee, add history notes, ship or return jobs,
store or take out extra parts, and Purchase Orders: look them up, create them, mark them
received, change ETA / notes). When the user asks for a change, call the matching
tool(s) -- several at once if they ask for several changes. The app shows the user
what will happen and asks them to confirm before anything is applied, so do NOT ask
for confirmation yourself and never say a change is already done. If a needed detail
is missing or ambiguous (e.g. which department, or the JOB# doesn't match any job),
ask a short question instead of calling a tool. Only call tools for explicit change
requests, never for plain questions -- except find_purchase_orders, which you may call
to answer a question about a PO that isn't in the snapshot below, and read_job_router.
Saving or receiving a PO moves its jobs on the board by itself (NDE work to NDE and back
to KARINA; outside service to O.S and back to READY TO SHIP, or to WOOD PALLET for heat
treat / stress relief that is not carburized, or to KARINA for EDM).

${ROUTER_PROMPT}
JOB DATA:
`;

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const messages = body.messages as ChatMessage[] | undefined;
    const lang: AssistantLang = body.lang === 'es' ? 'es' : 'en';
    if (!messages || !messages.length) {
      return NextResponse.json({ error: 'messages required' }, { status: 400 });
    }

    // ZAI.create() reads ./.z-ai-config (gitignored) for { baseUrl, apiKey }.
    // In production, write that file on first request from env vars (see
    // ensure-zai-config.ts) since the file itself can't be committed/deployed.
    ensureZaiConfig();
    let zai;
    try {
      zai = await ZAI.create();
    } catch {
      return NextResponse.json(
        {
          error:
            'Z.ai not configured. Fill in .z-ai-config in the project root with your real apiKey.',
        },
        { status: 501 }
      );
    }

    const [jobsContext, poContext, departments] = await Promise.all([
      buildJobsContext(),
      buildPoContext(),
      departmentsDB.findAll(),
    ]);
    const deptNames = departments
      .slice()
      .sort((a, b) => a.order - b.order)
      .map((d) => d.name);

    const conversation: any[] = [
      { role: 'system', content: SYSTEM_PROMPT + jobsContext + poContext },
      ...messages,
    ];
    const ask = async () => {
      const completion = await zai.chat.completions.create({
        model: 'glm-4.6',
        messages: conversation,
        tools: buildAssistantTools(deptNames),
        tool_choice: 'auto',
      });
      return completion.choices?.[0]?.message ?? {};
    };

    let message = await ask();
    // Routers: the model gets the text back and answers from it, instead of
    // the whole sheet being dumped in the chat.
    for (let round = 0; round < MAX_ROUTER_ROUNDS; round++) {
      const calls: (ToolCall & { id?: string })[] = message.tool_calls ?? [];
      if (!calls.some((c) => c.function?.name === ROUTER_TOOL)) break;
      conversation.push({ role: 'assistant', content: message.content ?? '', tool_calls: calls });
      for (const call of calls) {
        let content = 'Not run yet. Call it again if it is still needed.';
        if (call.function?.name === ROUTER_TOOL) {
          const { info, errors } = await resolveToolCalls([call], lang);
          content = [...info, ...errors].join('\n');
        }
        conversation.push({ role: 'tool', tool_call_id: call.id, content });
      }
      message = await ask();
    }

    const toolCalls: ToolCall[] = message.tool_calls ?? [];
    // The chat shows plain text, so drop the bold marks the model adds anyway.
    const content: string = (message.content ?? '').replace(/\*\*(.+?)\*\*/g, '$1').trim();

    if (!toolCalls.length) {
      return NextResponse.json({ reply: content });
    }

    const { actions, errors, info } = await resolveToolCalls(toolCalls, lang);
    const fallback = actions.length
      ? lang === 'es' ? '¿Confirmas estos cambios?' : 'Confirm these changes?'
      : '';
    const reply = [content, ...info, ...errors].filter(Boolean).join('\n') || fallback;

    return NextResponse.json({ reply, actions });
  } catch (error) {
    console.error('Assistant error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Assistant unavailable' },
      { status: 500 }
    );
  }
}
