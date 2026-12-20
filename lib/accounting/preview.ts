// The browser only gets the requested page. The archive and its password stay on the server.
export async function previewPage(
  bytes: Uint8Array,
  page: number,
  password?: string,
) {
  const [{ getDocument }, { createCanvas }] = await Promise.all([
    import("pdfjs-dist/legacy/build/pdf.mjs"),
    import("@napi-rs/canvas"),
  ]);
  const task = getDocument({
    data: new Uint8Array(bytes),
    password,
    isEvalSupported: false,
    useSystemFonts: false,
    verbosity: 0,
  });
  try {
    const pdf = await task.promise;
    if (page > pdf.numPages) throw new Error("Brak strony");
    const sheet = await pdf.getPage(page);
    const size = sheet.getViewport({ scale: 1 });
    const scale = 2000 / Math.max(size.width, size.height);
    const viewport = sheet.getViewport({ scale });
    const canvas = createCanvas(
      Math.ceil(viewport.width),
      Math.ceil(viewport.height),
    );
    await sheet.render({
      canvas: null,
      canvasContext: canvas.getContext(
        "2d",
      ) as unknown as CanvasRenderingContext2D,
      viewport,
    }).promise;
    return new Response(new Uint8Array(await canvas.encode("jpeg", 90)), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, no-store",
        "X-Page-Count": String(pdf.numPages),
        "X-Content-Type-Options": "nosniff",
      },
    });
  } finally {
    await task.destroy();
  }
}
