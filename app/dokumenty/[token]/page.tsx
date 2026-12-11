import ClientDocumentPortal from "@/components/grants/portal/ClientDocumentPortal";
export default async function DocumentsPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <ClientDocumentPortal token={token} />;
}
