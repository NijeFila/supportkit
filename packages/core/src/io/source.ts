/** Anything SupportKit can read bytes from, in browsers, workers and Node.js. */
export type ByteSource =
  | ReadableStream<Uint8Array>
  | AsyncIterable<Uint8Array>
  | Iterable<Uint8Array>
  | Uint8Array
  | Blob
  | string;

const SLICE = 1024 * 1024;

/** Normalizes any supported source to an async iterable of byte chunks. */
export async function* toChunks(source: ByteSource): AsyncGenerator<Uint8Array, void, undefined> {
  if (typeof source === 'string') {
    yield* sliceBytes(new TextEncoder().encode(source));
  } else if (source instanceof Uint8Array) {
    yield* sliceBytes(source);
  } else if (typeof Blob !== 'undefined' && source instanceof Blob) {
    yield* readStream(source.stream());
  } else if (isReadableStream(source)) {
    // Not every engine makes ReadableStream async-iterable yet (Safari), so read it directly.
    yield* readStream(source);
  } else if (Symbol.asyncIterator in source) {
    yield* source;
  } else {
    yield* source as Iterable<Uint8Array>;
  }
}

/** Large in-memory buffers are sliced so progress, limits and cancellation still apply. */
function* sliceBytes(bytes: Uint8Array): Generator<Uint8Array> {
  for (let offset = 0; offset < bytes.length; offset += SLICE) {
    yield bytes.subarray(offset, offset + SLICE);
  }
}

function isReadableStream(value: unknown): value is ReadableStream<Uint8Array> {
  return typeof (value as ReadableStream | null)?.getReader === 'function';
}

async function* readStream(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    // Runs on early exit too, so an abandoned file read does not keep running.
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** Wraps an async iterator in a pull-based ReadableStream so it can go through a TransformStream. */
export function toReadableStream(chunks: AsyncIterator<Uint8Array>): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const { done, value } = await chunks.next();
        if (done) controller.close();
        else controller.enqueue(value);
      },
      async cancel(reason) {
        await chunks.return?.(reason);
      },
    },
    { highWaterMark: 0 },
  );
}
