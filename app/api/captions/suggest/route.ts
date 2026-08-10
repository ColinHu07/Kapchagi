import { requestUserId, unauthorized } from "../../_lib/request-user";

const OPTIONS = [
  "the small things stayed",
  "we took the long way",
  "the people who showed up",
  "this was the good part",
  "somewhere between then and now",
];

export async function POST(request: Request) {
  const userId = requestUserId(request);
  if (!userId) return unauthorized();
  const body = (await request.json()) as { summary?: string; tags?: string[] };
  const safeSummary = (body.summary ?? "").replace(/[^a-zA-Z0-9 ,.'-]/g, "").slice(0, 160);
  const tagLead = body.tags?.find((tag) => /^[a-z -]{2,24}$/i.test(tag));
  const suggestions = [
    tagLead ? `${tagLead}, in a new light` : OPTIONS[0],
    safeSummary ? `the days around ${safeSummary.split(" ").slice(0, 3).join(" ")}` : OPTIONS[1],
    OPTIONS[(safeSummary.length + (tagLead?.length ?? 0)) % OPTIONS.length],
  ];
  return Response.json({ suggestions: suggestions.map((value) => value.slice(0, 56)) });
}

