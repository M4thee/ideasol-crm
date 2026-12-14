import { notFound } from "next/navigation";
import OrderQuestion from "@/components/scheduling/OrderQuestion";
import { isQuestionPath } from "@/lib/scheduling/questionLink";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string; thread: string[] }>;
}) {
  const { id, thread } = await params;
  if (
    thread.length !== 3 ||
    !isQuestionPath(`/sales/${id}/montaz/${thread.join("/")}`)
  )
    notFound();
  return (
    <OrderQuestion
      key={id + thread.join("/")}
      saleId={id}
      trialId={thread[0]}
      crew={thread[1]}
      messageId={thread[2]}
    />
  );
}
