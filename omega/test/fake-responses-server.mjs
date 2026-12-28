// A minimal local stand-in for the OpenAI Responses API (POST /v1/responses), for tests with no key.
import { createServer } from "node:http";

export async function startFakeResponsesServer(reply) {
  const requests = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      requests.push({ path: req.url, body });
      if (req.method !== "POST" || !req.url.endsWith("/responses")) {
        res.writeHead(404, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: { message: `no route ${req.url}` } }));
      }
      const text = reply(body);
      const response = {
        id: `resp_${requests.length}`,
        object: "response",
        created_at: Math.floor(Date.now() / 1000),
        status: "completed",
        model: body.model,
        output: [{ type: "message", id: `msg_${requests.length}`, role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] }],
        output_text: text,
        usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150 }
      };
      if (body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
        send("response.created", { response: { ...response, status: "in_progress", output: [] } });
        send("response.output_text.delta", { item_id: response.output[0].id, output_index: 0, content_index: 0, delta: text });
        send("response.output_item.done", { output_index: 0, item: response.output[0] });
        send("response.completed", { response });
        return res.end();
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(response));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
    requests,
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); })
  };
}
