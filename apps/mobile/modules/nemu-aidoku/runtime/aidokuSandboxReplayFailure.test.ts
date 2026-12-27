import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import { NemuAidokuSandbox } from "./aidokuSandboxRuntime";

// A minimal aidoku-rs login source, assembled by hand: `handle_basic_login`
// posts to domain A and, when that request fails, to domain B — the way JM
// walks its domain list. It returns `status == 200` of the first request that
// got a response, else false — or, built with `exhausted: "bail"`, fails
// with a source message (aidoku-rs `bail!`), as JM does once every domain is
// down.
const DOMAIN_A = "https://a.example/login";
const DOMAIN_B = "https://b.example/login";
const URL_A_OFFSET = 0;
const URL_B_OFFSET = 32;
const TRUE_RESULT_OFFSET = 64;
const FALSE_RESULT_OFFSET = 80;

function uleb(value: number): number[] {
  const out: number[] = [];
  do {
    let byte = value & 0x7f;
    value >>>= 7;
    if (value !== 0) byte |= 0x80;
    out.push(byte);
  } while (value !== 0);
  return out;
}

function sleb(value: number): number[] {
  const out: number[] = [];
  for (;;) {
    const byte = value & 0x7f;
    value >>= 7;
    if ((value === 0 && (byte & 0x40) === 0) || (value === -1 && (byte & 0x40) !== 0)) {
      out.push(byte);
      return out;
    }
    out.push(byte | 0x80);
  }
}

const vec = (items: number[][]) => [...uleb(items.length), ...items.flat()];
const name = (text: string) => [...uleb(text.length), ...strToU8(text)];
const section = (id: number, body: number[]) => [id, ...uleb(body.length), ...body];

function loginSourceWasm(exhausted: "decline" | "bail" = "decline"): Uint8Array {
  const I32 = 0x7f;
  const i32Const = (value: number) => [0x41, ...sleb(value)];
  const call = (index: number) => [0x10, index];
  const [INIT, SET_URL, SEND, STATUS] = [0, 1, 2, 3];
  const RID = 3;
  // rid = init(0); set_url(rid, url); if send(rid) == 0 → return status == 200
  const tryDomain = (offset: number, length: number) => [
    ...i32Const(0), ...call(INIT), 0x21, RID,
    0x20, RID, ...i32Const(offset), ...i32Const(length), ...call(SET_URL), 0x1a,
    0x20, RID, ...call(SEND), 0x45,
    0x04, 0x40,
    0x20, RID, ...call(STATUS), ...i32Const(200), 0x46,
    0x04, I32, ...i32Const(TRUE_RESULT_OFFSET), 0x05, ...i32Const(FALSE_RESULT_OFFSET), 0x0b,
    0x0f,
    0x0b,
  ];
  const login = [
    ...vec([[1, I32]]),
    ...tryDomain(URL_A_OFFSET, DOMAIN_A.length),
    ...tryDomain(URL_B_OFFSET, DOMAIN_B.length),
    // -1 is `AidokuResultErrorCode.Message`.
    ...i32Const(exhausted === "bail" ? -1 : FALSE_RESULT_OFFSET),
    0x0b,
  ];
  const stub = [...vec([]), ...i32Const(0), 0x0b];
  const data = new Uint8Array(96);
  data.set(strToU8(DOMAIN_A), URL_A_OFFSET);
  data.set(strToU8(DOMAIN_B), URL_B_OFFSET);
  // Result buffers: i32 length (header + payload), i32 capacity, postcard bool.
  data.set([9, 0, 0, 0, 9, 0, 0, 0, 1], TRUE_RESULT_OFFSET);
  data.set([9, 0, 0, 0, 9, 0, 0, 0, 0], FALSE_RESULT_OFFSET);

  return Uint8Array.from([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...section(1, vec([
      [0x60, ...vec([[I32]]), ...vec([[I32]])],
      [0x60, ...vec([[I32], [I32], [I32]]), ...vec([[I32]])],
      [0x60, ...vec([]), ...vec([[I32]])],
    ])),
    ...section(2, vec([
      [...name("net"), ...name("init"), 0x00, 0],
      [...name("net"), ...name("set_url"), 0x00, 1],
      [...name("net"), ...name("send"), 0x00, 0],
      [...name("net"), ...name("get_status_code"), 0x00, 0],
    ])),
    ...section(3, vec([[1], [2]])),
    ...section(5, vec([[0x00, 1]])),
    ...section(7, vec([
      [...name("memory"), 0x02, 0],
      [...name("handle_basic_login"), 0x00, 4],
      [...name("get_search_manga_list"), 0x00, 5],
    ])),
    ...section(10, vec([
      [...uleb(login.length), ...login],
      [...uleb(stub.length), ...stub],
    ])),
    ...section(11, vec([
      [0x00, ...i32Const(0), 0x0b, ...uleb(data.length), ...data],
    ])),
  ]);
}

const SOURCE_ID = "test.replay-failure";
const BAILING_SOURCE_ID = "test.replay-failure-bail";
const namedData = new Map<string, Uint8Array>();
let namedDataSequence = 0;
let operationSequence = 0;

function provideNamedData(bytes: Uint8Array): string {
  const dataName = `data-${namedDataSequence++}`;
  namedData.set(dataName, bytes);
  return dataName;
}

type Reply = {
  status: string;
  cursor?: number;
  request?: { url: string };
  value?: unknown;
  code?: string;
  detail?: string;
};

type Answer = { status: number } | { failure: string };

/** Runs a login, answering each source request from `answers` by URL. */
async function login(
  answers: Record<string, Answer>,
  sessionId = "session",
): Promise<{
  requests: string[];
  reply: Reply;
}> {
  const operationId = `operation-${operationSequence++}`;
  const started = JSON.parse(
    NemuAidokuSandbox.beginOperation(
      operationId,
      sessionId,
      { kind: "handle-basic-login", key: "login", username: "user", password: "wrong" },
      Date.now(),
    ),
  ) as Reply;
  expect(started.status).toBe("started");
  const requests: string[] = [];
  try {
    for (;;) {
      const reply = JSON.parse(
        await NemuAidokuSandbox.executeOperation(operationId),
      ) as Reply;
      if (reply.status !== "http-request") return { requests, reply };
      const url = reply.request!.url;
      requests.push(url);
      const answer = answers[url];
      if (!answer) throw new Error(`Unexpected request to ${url}`);
      const appended = JSON.parse(
        "failure" in answer
          ? NemuAidokuSandbox.appendReplayFailure(
              operationId,
              reply.cursor!,
              reply.request,
              answer.failure,
            )
          : await NemuAidokuSandbox.appendReplayResponse(
              operationId,
              reply.cursor!,
              reply.request,
              answer.status,
              {},
              provideNamedData(new Uint8Array()),
              url,
            ),
      ) as Reply;
      expect(appended.status).toBe("appended");
    }
  } finally {
    NemuAidokuSandbox.finishOperation(operationId);
  }
}

describe("a source request that fails in transport", () => {
  // The runtime logs every failed `net.send`; the failures here are the point.
  const consoleError = spyOn(console, "error").mockImplementation(() => {});
  afterAll(() => consoleError.mockRestore());

  beforeAll(async () => {
    (globalThis as { android?: unknown }).android = {
      async consumeNamedDataAsArrayBuffer(dataName: string) {
        const bytes = namedData.get(dataName);
        if (!bytes) throw new Error("Aidoku named data is unavailable.");
        namedData.delete(dataName);
        return bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        );
      },
    };
    for (const [sessionId, sourceId, exhausted] of [
      ["session", SOURCE_ID, "decline"],
      ["bailing-session", BAILING_SOURCE_ID, "bail"],
    ] as const) {
      const aix = zipSync({
        "Payload/source.json": strToU8(
          JSON.stringify({
            info: { id: sourceId, name: "Replay", version: 1, languages: ["en"] },
          }),
        ),
        "Payload/main.wasm": loginSourceWasm(exhausted),
      });
      const registered = JSON.parse(
        await NemuAidokuSandbox.registerSession(
          sessionId,
          sourceId,
          sourceId,
          1,
          provideNamedData(aix),
          {},
          {},
          false,
        ),
      ) as Reply;
      expect(registered).toEqual({ status: "registered" });
    }
  });

  test("goes back to the source, which falls through to its next domain", async () => {
    const accepted = await login({
      [DOMAIN_A]: { failure: "The request timed out." },
      [DOMAIN_B]: { status: 200 },
    });
    expect(accepted.requests).toEqual([DOMAIN_A, DOMAIN_B]);
    expect(accepted.reply).toMatchObject({ status: "complete", value: true });

    const rejected = await login({
      [DOMAIN_A]: { failure: "The network connection was lost." },
      [DOMAIN_B]: { status: 401 },
    });
    expect(rejected.requests).toEqual([DOMAIN_A, DOMAIN_B]);
    expect(rejected.reply).toMatchObject({ status: "complete", value: false });
  });

  test("a login declined right after a failed request reports the failure, not rejected credentials", async () => {
    const { requests, reply } = await login({
      [DOMAIN_A]: { failure: "A server with the specified hostname could not be found." },
      [DOMAIN_B]: { failure: "The request timed out." },
    });
    expect(requests).toEqual([DOMAIN_A, DOMAIN_B]);
    expect(reply).toEqual({
      status: "error",
      code: "runtime-failed",
      detail: "The request timed out.",
      errorName: "AidokuReplayTransportError",
    });
  });

  test("a source that gives up after its requests failed reports the failure, not rejected credentials", async () => {
    const { requests, reply } = await login(
      {
        [DOMAIN_A]: { failure: "The request timed out." },
        [DOMAIN_B]: { failure: "The network connection was lost." },
      },
      "bailing-session",
    );
    expect(requests).toEqual([DOMAIN_A, DOMAIN_B]);
    expect(reply).toEqual({
      status: "error",
      code: "runtime-failed",
      detail: "The network connection was lost.",
      errorName: "AidokuReplayTransportError",
    });
  });

  test("a server's answer still reaches the source unchanged", async () => {
    const { requests, reply } = await login({ [DOMAIN_A]: { status: 401 } });
    expect(requests).toEqual([DOMAIN_A]);
    expect(reply).toMatchObject({ status: "complete", value: false });
  });

  test("is only recorded against the pending request", async () => {
    const operationId = `operation-${operationSequence++}`;
    NemuAidokuSandbox.beginOperation(
      operationId,
      "session",
      { kind: "handle-basic-login", key: "login", username: "user", password: "wrong" },
      Date.now(),
    );
    try {
      const pending = JSON.parse(
        await NemuAidokuSandbox.executeOperation(operationId),
      ) as Reply;
      expect(pending.status).toBe("http-request");
      const wrongRequest = JSON.parse(
        NemuAidokuSandbox.appendReplayFailure(
          operationId,
          pending.cursor!,
          { ...pending.request, url: DOMAIN_B },
          "The request timed out.",
        ),
      ) as Reply;
      expect(wrongRequest.status).toBe("error");
      expect(wrongRequest.code).toBe("replay-rejected");
      const wrongCursor = JSON.parse(
        NemuAidokuSandbox.appendReplayFailure(
          operationId,
          pending.cursor! + 1,
          pending.request,
          "The request timed out.",
        ),
      ) as Reply;
      expect(wrongCursor.code).toBe("replay-rejected");
    } finally {
      NemuAidokuSandbox.finishOperation(operationId);
    }
  });
});
