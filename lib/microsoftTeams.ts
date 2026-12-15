import {
  graphApiRequest,
  graphApiRequestWithAccessToken,
} from "@/lib/microsoftGraph";
import { getTeamsConnection } from "./teamsConnection";
import { buildMeetingConfirmationReminderMessage } from "@/lib/meetingConfirmation";
import type { BusinessArea } from "@/lib/businessAreas";
import { getMetaLeadBoardChatId } from "@/lib/metaLeadBoardNotification";

export type TeamsCalendarNotificationPayload = {
  userEmail: string;
  message: string;
};

export type TeamsNoteMentionNotificationPayload = {
  userEmail: string;
  mentionedByName: string;
  clientName: string;
  noteUrl: string;
};

export type TeamsMeetingConfirmationReminderPayload = {
  userEmail: string;
  advisorName: string;
  clientName: string;
  eventAt: string;
  eventUrl: string;
  kind?: "meeting" | "phone";
};

export type TeamsStickyNoteCreatedPayload = {
  authorName: string;
  noteUrl: string;
};

export type TeamsStickyNoteCommentPayload = {
  commenterName: string;
  noteAuthorName: string;
  commentContent: string;
  noteUrl: string;
};

export type TeamsStickyNoteReminderPayload = {
  authorName: string;
  noteContent: string;
  noteUrl: string;
};

export type TeamsChannelNotificationPayload = {
  message: string;
};

export type TeamsSaleNotificationPayload = {
  productsSummary: string;
  totalSummary?: string | null;
  sellerName: string;
  saleUrl?: string | null;
};

export type TeamsDelegatedChannelNotificationPayload = TeamsChannelNotificationPayload & {
  accessToken: string;
};

export type TeamsMetaLeadNotificationPayload = {
  assignedUserName: string;
  clientName: string;
  clientPhone: string;
  crmUrl?: string | null;
  isFallbackAssignment?: boolean;
  answers: {
    singleFamilyHouse?: string | null;
    yearlyElectricityBills?: string | null;
    hasPhotovoltaics?: string | null;
    postalCode?: string | null;
    preferredContactTime?: string | null;
  };
};

export type TeamsLeadAssignmentNotificationPayload = {
  campaignName: string;
  clientName: string;
  crmUrl: string;
  assignedUserName?: string | null;
  recipientIsOwner?: boolean;
};

export type TeamsDuplicateLeadNotificationPayload = {
  campaignName: string;
  clientName: string;
  crmUrl: string;
  assignedUserName?: string | null;
  recipientIsOwner?: boolean;
};

export type TeamsEnergyStorageLeadNotificationPayload = {
  advisorName?: string | null;
  clientName: string;
  clientPhone: string;
  postalCode: string;
  crmUrl?: string | null;
};

type GraphChannelMessage = {
  id: string;
};

type GraphChat = {
  id: string;
};

type GraphUser = {
  id: string;
  mail?: string | null;
  userPrincipalName?: string | null;
};

function requireEnv(name: string) {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Brakuje zmiennej środowiskowej: ${name}`);
  }

  return value;
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function displayValue(value?: string | null) {
  const normalizedValue = value?.trim();
  return normalizedValue ? escapeHtml(normalizedValue) : "brak danych";
}

export function buildTeamsMetaLeadMessage(payload: TeamsMetaLeadNotificationPayload) {
  const title = payload.isFallbackAssignment
    ? "⚠️ Nowy lead MetaADS wymaga ręcznej weryfikacji lokalizacji"
    : "🔥 Przypisano nowy lead MetaADS";

  const lines = [
    `<strong>${title}</strong>`,
    "",
    `Przypisany użytkownik: <strong>${escapeHtml(payload.assignedUserName)}</strong>`,
    `Klient: <strong>${displayValue(payload.clientName)}</strong>`,
    `Telefon: <strong>${displayValue(payload.clientPhone)}</strong>`,
    "",
    `1. Czy mieszkasz w domu jednorodzinnym? ${displayValue(payload.answers.singleFamilyHouse)}`,
    `2. Ile wynoszą Twoje rachunki? ${displayValue(payload.answers.yearlyElectricityBills)}`,
    `3. Czy masz fotowoltaikę? ${displayValue(payload.answers.hasPhotovoltaics)}`,
    `4. Kod pocztowy inwestycji: ${displayValue(payload.answers.postalCode)}`,
  ];

  if (payload.answers.preferredContactTime) {
    lines.push(
      `5. Preferowana pora kontaktu: ${displayValue(payload.answers.preferredContactTime)}`
    );
  }

  if (payload.crmUrl) {
    lines.push("", `<a href="${escapeHtml(payload.crmUrl)}">Otwórz klienta w CRM</a>`);
  }

  return lines.join("\n");
}

export function buildTeamsLeadAssignmentMessage(
  payload: TeamsLeadAssignmentNotificationPayload
) {
  const clientLink = `<a href="${escapeHtml(payload.crmUrl)}">${displayValue(payload.clientName)}</a>`;

  if (payload.recipientIsOwner) {
    return [
      "<strong>🔥 Nowy lead w CRM</strong>",
      "",
      `Użytkownikowi <strong>${displayValue(payload.assignedUserName)}</strong> został przypisany do obsługi nowy lead z kampanii <strong>${displayValue(payload.campaignName)}</strong>.`,
      "",
      clientLink,
      "",
      "Dopilnuj, aby doradca skontaktował się z klientem i w razie konieczności przepisz leada innemu doradcy.",
    ].join("\n");
  }

  return [
    "<strong>🔥 Nowy lead w CRM</strong>",
    "",
    `Do obsługi został Ci przypisany nowy lead z kampanii <strong>${displayValue(payload.campaignName)}</strong>.`,
    "Niezwłocznie skontaktuj się z klientem.",
    "",
    `Klient: ${clientLink}`,
  ].join("\n");
}

export function buildTeamsDuplicateLeadMessage(
  payload: TeamsDuplicateLeadNotificationPayload
) {
  const clientLink = `<a href="${escapeHtml(payload.crmUrl)}">${displayValue(payload.clientName)}</a>`;

  if (payload.recipientIsOwner) {
    return [
      "<strong>♻️ Ponowne zgłoszenie — wykryto duplikat</strong>",
      "",
      `Klient z kampanii <strong>${displayValue(payload.campaignName)}</strong> już istnieje w CRM u użytkownika <strong>${displayValue(payload.assignedUserName)}</strong>.`,
      "Nie utworzono nowej karty; ankietę dopisano do istniejącej historii.",
      "",
      clientLink,
    ].join("\n");
  }

  return [
    "<strong>♻️ Ponowne zgłoszenie — wykryto duplikat</strong>",
    "",
    `Istniejący klient ponownie przesłał formularz kampanii <strong>${displayValue(payload.campaignName)}</strong>.`,
    "Nie utworzono nowej karty; ankietę dopisano do historii, a klient wrócił na górę listy.",
    "",
    `Klient: ${clientLink}`,
  ].join("\n");
}

export function buildTeamsEnergyStorageLeadDirectMessage(
  payload: TeamsEnergyStorageLeadNotificationPayload
) {
  const lines = [
    "<strong>🔥 Przypisano Ci nowego leada do obsługi</strong>",
    "",
    "Kampania: <strong>Kalkulator Magazynu Energii</strong>",
    `Klient: <strong>${displayValue(payload.clientName)}</strong>`,
    `Kod pocztowy: <strong>${displayValue(payload.postalCode)}</strong>`,
    `Telefon: <strong>${displayValue(payload.clientPhone)}</strong>`,
  ];

  if (payload.crmUrl) {
    lines.push("", `<a href="${escapeHtml(payload.crmUrl)}">Otwórz klienta w CRM</a>`);
  }

  return lines.join("\n");
}

export function buildTeamsEnergyStorageLeadChannelMessage(
  payload: TeamsEnergyStorageLeadNotificationPayload
) {
  const lines = [
    "<strong>📥 Nowy lead CRM</strong>",
    "",
    "Źródło: <strong>Kalkulator Magazynu Energii</strong>",
    `Klient: <strong>${displayValue(payload.clientName)}</strong>`,
    `Kod pocztowy: <strong>${displayValue(payload.postalCode)}</strong>`,
    `Telefon: <strong>${displayValue(payload.clientPhone)}</strong>`,
    `Przypisano do: <strong>${displayValue(payload.advisorName)}</strong>`,
  ];

  if (payload.crmUrl) {
    lines.push("", `<a href="${escapeHtml(payload.crmUrl)}">Otwórz klienta w CRM</a>`);
  }

  return lines.join("\n");
}

export function buildTeamsSaleChannelMessage(payload: TeamsSaleNotificationPayload) {
  const lines = [
    "<strong>🔥 Nowa sprzedaż pojawiła się w CRM! 🔥</strong>",
    `Produkt: <strong>${displayValue(payload.productsSummary)}</strong>`,
  ];

  if (payload.totalSummary?.trim()) {
    lines.push(`Łącznie: <strong>${displayValue(payload.totalSummary)}</strong>`);
  }

  lines.push(
    `Sprzedawca: <strong>${displayValue(payload.sellerName)}</strong>`,
    "Gratulacje! 👏"
  );

  return lines.join("\n");
}

export function buildTeamsNoteMentionMessage(payload: TeamsNoteMentionNotificationPayload) {
  const lines = [
    `<strong>💬 Wspomniano o Tobie w notatce CRM</strong>`,
    "",
    `Użytkownik <strong>${displayValue(payload.mentionedByName)}</strong> wspomniał o Tobie w notatce na kliencie <strong>${displayValue(payload.clientName)}</strong>.`,
    "",
    `<a href="${escapeHtml(payload.noteUrl)}">Otwórz klienta w CRM</a>`,
  ];

  return lines.join("\n");
}

export function buildTeamsMeetingConfirmationReminderMessage(
  payload: TeamsMeetingConfirmationReminderPayload
) {
  return buildMeetingConfirmationReminderMessage(payload);
}

export function buildTeamsStickyNoteCreatedMessage(payload: TeamsStickyNoteCreatedPayload) {
  return [
    "<strong>📝 Nowa notatka na tablicy zadań</strong>",
    "",
    `<em>Pojawiła się nowa notatka na tablicy zadań w CRM od <strong>${displayValue(payload.authorName)}</strong>.</em>`,
    "",
    `<a href="${escapeHtml(payload.noteUrl)}">Otwórz i wyróżnij notatkę w CRM</a>`,
  ].join("\n");
}

export function buildTeamsStickyNoteCommentMessage(payload: TeamsStickyNoteCommentPayload) {
  return [
    "<strong>💬 Nowy komentarz na tablicy zadań</strong>",
    "",
    `Użytkownik <strong>${displayValue(payload.commenterName)}</strong> skomentował notatkę użytkownika <strong>${displayValue(payload.noteAuthorName)}</strong> na tablicy zadań w CRM:`,
    "",
    `<a href="${escapeHtml(payload.noteUrl)}">${displayValue(payload.commentContent)}</a>`,
  ].join("\n");
}

export function buildTeamsStickyNoteReminderMessage(payload: TeamsStickyNoteReminderPayload) {
  return [
    "<strong>⏰ Przypomnienie z tablicy zadań</strong>",
    "",
    `Notatka użytkownika <strong>${displayValue(payload.authorName)}</strong>:`,
    "",
    `<a href="${escapeHtml(payload.noteUrl)}">${displayValue(payload.noteContent)}</a>`,
  ].join("\n");
}

export async function sendTeamsCalendarNotification(
  payload: TeamsCalendarNotificationPayload
) {
  const teamId = requireEnv("MICROSOFT_TEAMS_TEAM_ID");
  const channelId = requireEnv("MICROSOFT_TEAMS_CHANNEL_ID");

  const message = await graphApiRequest<GraphChannelMessage>(
    `https://graph.microsoft.com/v1.0/teams/${encodeURIComponent(teamId)}/channels/${encodeURIComponent(channelId)}/messages`,
    {
      method: "POST",
      body: JSON.stringify({
        body: {
          contentType: "html",
          content: payload.message.replaceAll("\n", "<br />"),
        },
      }),
    }
  );

  return {
    success: true,
    messageId: message.id,
  };
}

export async function sendTeamsLeadChannelNotification(
  payload: TeamsChannelNotificationPayload
) {
  const teamId = process.env.MICROSOFT_TEAMS_LEADS_TEAM_ID || requireEnv("MICROSOFT_TEAMS_TEAM_ID");
  const channelId = process.env.MICROSOFT_TEAMS_LEADS_CHANNEL_ID || requireEnv("MICROSOFT_TEAMS_CHANNEL_ID");

  const message = await graphApiRequest<GraphChannelMessage>(
    `https://graph.microsoft.com/v1.0/teams/${encodeURIComponent(teamId)}/channels/${encodeURIComponent(channelId)}/messages`,
    {
      method: "POST",
      body: JSON.stringify({
        body: {
          contentType: "html",
          content: payload.message.replaceAll("\n", "<br />"),
        },
      }),
    }
  );

  return {
    success: true,
    messageId: message.id,
  };
}

export async function sendTeamsSaleChannelNotification(
  payload: TeamsChannelNotificationPayload
) {
  const salesChatId = process.env.MICROSOFT_TEAMS_SALES_CHAT_ID;

  if (salesChatId) {
    const { accessToken } = await getTeamsConnection();
    const message = await graphApiRequestWithAccessToken<GraphChannelMessage>(
      `https://graph.microsoft.com/v1.0/chats/${encodeURIComponent(salesChatId)}/messages`,
      accessToken,
      {
        method: "POST",
        body: JSON.stringify({
          body: {
            contentType: "html",
            content: payload.message.replaceAll("\n", "<br />"),
          },
        }),
      }
    );

    return {
      success: true,
      messageId: message.id,
    };
  }

  const teamId = process.env.MICROSOFT_TEAMS_SALES_TEAM_ID || requireEnv("MICROSOFT_TEAMS_TEAM_ID");
  const channelId = process.env.MICROSOFT_TEAMS_SALES_CHANNEL_ID || requireEnv("MICROSOFT_TEAMS_CHANNEL_ID");

  const message = await graphApiRequest<GraphChannelMessage>(
    `https://graph.microsoft.com/v1.0/teams/${encodeURIComponent(teamId)}/channels/${encodeURIComponent(channelId)}/messages`,
    {
      method: "POST",
      body: JSON.stringify({
        body: {
          contentType: "html",
          content: payload.message.replaceAll("\n", "<br />"),
        },
      }),
    }
  );

  return {
    success: true,
    messageId: message.id,
  };
}

export async function sendTeamsDirectNotification(payload: TeamsCalendarNotificationPayload) {
  const targetEmail = payload.userEmail.trim();
  if (!targetEmail) throw new Error("Brakuje adresu e-mail odbiorcy Teams.");
  const { accessToken, senderId } = await getTeamsConnection();

  const recipient = await graphApiRequestWithAccessToken<GraphUser>(
    `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(targetEmail)}?$select=id,mail,userPrincipalName`,
    accessToken
  );

  if (!recipient.id || senderId === recipient.id) {
    throw new Error("Brak odrębnego odbiorcy prywatnej wiadomości Teams.");
  }

  const chat = await graphApiRequestWithAccessToken<GraphChat>(
    "https://graph.microsoft.com/v1.0/chats",
    accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        chatType: "oneOnOne",
        members: [
          {
            "@odata.type": "#microsoft.graph.aadUserConversationMember",
            roles: ["owner"],
            "user@odata.bind": `https://graph.microsoft.com/v1.0/users('${senderId}')`,
          },
          {
            "@odata.type": "#microsoft.graph.aadUserConversationMember",
            roles: ["owner"],
            "user@odata.bind": `https://graph.microsoft.com/v1.0/users('${recipient.id}')`,
          },
        ],
      }),
    }
  );

  const message = await graphApiRequestWithAccessToken<GraphChannelMessage>(
    `https://graph.microsoft.com/v1.0/chats/${encodeURIComponent(chat.id)}/messages`,
    accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        body: {
          contentType: "html",
          content: payload.message.replaceAll("\n", "<br />"),
        },
      }),
    }
  );

  return {
    success: true,
    chatId: chat.id,
    messageId: message.id,
  };
}

export const sendTeamsDirectMetaLeadNotification = sendTeamsDirectNotification;

export async function sendTeamsBoardMetaLeadNotification(
  payload: TeamsChannelNotificationPayload & { businessArea: BusinessArea }
) {
  const boardChatId = getMetaLeadBoardChatId(payload.businessArea);
  const { accessToken } = await getTeamsConnection();
  const message = await graphApiRequestWithAccessToken<GraphChannelMessage>(
    `https://graph.microsoft.com/v1.0/chats/${encodeURIComponent(boardChatId)}/messages`,
    accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        body: {
          contentType: "html",
          content: payload.message.replaceAll("\n", "<br />"),
        },
      }),
    }
  );

  return {
    success: true,
    chatId: boardChatId,
    messageId: message.id,
  };
}

export const sendTeamsDirectEnergyStorageLeadNotification = sendTeamsDirectNotification;

export async function sendTeamsDirectNoteMentionNotification(
  payload: TeamsNoteMentionNotificationPayload
) {
  return sendTeamsDirectNotification({
    userEmail: payload.userEmail,
    message: buildTeamsNoteMentionMessage(payload),
  });
}

async function sendTeamsStickyChatNotification(chatId: string, messageContent: string) {
  const { accessToken } = await getTeamsConnection();
  const message = await graphApiRequestWithAccessToken<GraphChannelMessage>(
    `https://graph.microsoft.com/v1.0/chats/${encodeURIComponent(chatId)}/messages`,
    accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        body: {
          contentType: "html",
          content: messageContent.replaceAll("\n", "<br />"),
        },
      }),
    }
  );

  return { success: true, chatId, messageId: message.id };
}

export async function sendTeamsStickyManagementNotification(message: string) {
  return sendTeamsStickyChatNotification(requireEnv("MICROSOFT_TEAMS_BOARD_CHAT_ID"), message);
}

export async function sendTeamsStickyGeneralNotification(message: string) {
  return sendTeamsStickyChatNotification(
    requireEnv("MICROSOFT_TEAMS_GENERAL_CHAT_ID"),
    message
  );
}

export const sendTeamsStickyDirectNotification = sendTeamsDirectNotification;

export async function sendTeamsDirectMeetingConfirmationReminder(
  payload: TeamsMeetingConfirmationReminderPayload
) {
  const message = buildTeamsMeetingConfirmationReminderMessage(payload);
  return sendTeamsDirectNotification({ userEmail: payload.userEmail, message });
}

export async function sendTeamsDelegatedLeadChannelNotification(
  payload: TeamsDelegatedChannelNotificationPayload
) {
  const teamId = process.env.MICROSOFT_TEAMS_LEADS_TEAM_ID || requireEnv("MICROSOFT_TEAMS_TEAM_ID");
  const channelId = process.env.MICROSOFT_TEAMS_LEADS_CHANNEL_ID || requireEnv("MICROSOFT_TEAMS_CHANNEL_ID");

  const message = await graphApiRequestWithAccessToken<GraphChannelMessage>(
    `https://graph.microsoft.com/v1.0/teams/${encodeURIComponent(teamId)}/channels/${encodeURIComponent(channelId)}/messages`,
    payload.accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        body: {
          contentType: "html",
          content: payload.message.replaceAll("\n", "<br />"),
        },
      }),
    }
  );

  return {
    success: true,
    messageId: message.id,
  };
}
