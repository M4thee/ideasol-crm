export type DeliveryState = "new" | "pending" | "sent" | "uncertain";
export type DeliveryChannel = "email" | "sms";
export class DeliveryUncertainError extends Error {}
/** A persisted pending state is never retried automatically: SMTP/API may have accepted the message. */
export async function deliverGrantOnce(options: {
  state: Record<DeliveryChannel, DeliveryState>;
  channels?: DeliveryChannel[];
  claim: (channel: DeliveryChannel) => Promise<boolean>;
  send: (channel: DeliveryChannel) => Promise<string>;
  sent: (channel: DeliveryChannel, providerId: string) => Promise<void>;
  uncertain: (channel: DeliveryChannel) => Promise<void>;
}) {
  for (const channel of options.channels || ["email", "sms"]) {
    if (options.state[channel] === "sent") continue;
    if (options.state[channel] !== "new")
      throw new DeliveryUncertainError(
        "Poprzednia próba wysyłki wymaga sprawdzenia. Wiadomości nie zostały ponownie wysłane.",
      );
    if (!(await options.claim(channel)))
      throw new DeliveryUncertainError(
        "Wysyłka tej wiadomości jest już obsługiwana.",
      );
    try {
      const id = await options.send(channel);
      if (!id) throw new Error("Missing provider receipt");
      await options.sent(channel, id);
    } catch {
      await options.uncertain(channel);
      throw new DeliveryUncertainError(
        "Nie udało się potwierdzić wysyłki. Administrator powinien sprawdzić wiadomość u dostawcy przed ponowną próbą.",
      );
    }
  }
}
