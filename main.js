require("dotenv").config();

const express = require("express");
const app = express();

app.use(express.json());

// ---------- Configuration ----------
const PORT = process.env.PORT || 3000;
const VERIFY_TOKEN = process.env.VERIFY_TOKEN;
const PAGE_ACCESS_TOKEN = process.env.PAGE_ACCESS_TOKEN;
const GRAPH_API_VERSION = process.env.GRAPH_API_VERSION || "v26.0";
const SETUP_GET_STARTED = process.env.SETUP_GET_STARTED === "true";
const DEBUG_WEBHOOK = process.env.DEBUG_WEBHOOK === "true";

if (!VERIFY_TOKEN) {
  console.error("Missing VERIFY_TOKEN in .env");
  process.exit(1);
}

// ---------- FAQ Content ----------
const faqs = {
  FAQ_MENU: {
    question: "Menu",
    keywords: [
      "menu",
      "food",
      "drink",
      "drinks",
      "coffee",
      "coffee menu",
      "what do you serve"
    ],
    answer:
      "Thanks for checking out Elsewhere Cafe! ☕ Our menu information in this demo is sample content. Please message our team for the latest food and drink selections."
  },

  FAQ_HOURS: {
    question: "Opening Hours",
    keywords: [
      "hours",
      "open",
      "opening",
      "close",
      "closing",
      "schedule",
      "what time"
    ],
    answer:
      "For Elsewhere Cafe's current opening hours, please check our latest Facebook Page updates or message our team. (Demo: add the cafe's confirmed hours here.)"
  },

  FAQ_LOCATION: {
    question: "Location",
    keywords: [
      "location",
      "address",
      "where",
      "directions",
      "map",
      "how to get"
    ],
    answer:
      "Looking for us? Please check the address and map on Elsewhere Cafe's Facebook Page, or message our team for directions. (Demo: add the confirmed cafe address here.)"
  },

  FAQ_RESERVATIONS: {
    question: "Reservations",
    keywords: [
      "reservation",
      "reservations",
      "reserve",
      "booking",
      "book",
      "table"
    ],
    answer:
      "For table reservations, please message our team with your preferred date, time, number of guests, and name. Our staff can confirm availability."
  },

  FAQ_TAKEOUT: {
    question: "Takeout & Delivery",
    keywords: [
      "takeout",
      "take away",
      "takeaway",
      "delivery",
      "deliver",
      "pickup",
      "pick up"
    ],
    answer:
      "For takeout or delivery options, please message our team so we can confirm the available services and ordering instructions."
  },

  FAQ_CONTACT: {
    question: "Contact Us",
    keywords: [
      "contact",
      "phone",
      "email",
      "number",
      "talk",
      "staff",
      "admin"
    ],
    answer:
      "You can contact the Elsewhere Cafe team by sending a message here. Choose Talk to Staff if you'd like a team member to follow up."
  },

  FAQ_ORDER: {
    question: "Order Online",
    keywords: [
      "order online",
      "order",
      "online ordering",
      "place an order"
    ],
    answer:
      "Ready to order from Elsewhere Cafe? ☕✨\n\nOrder here:"
  },

  FAQ_OTHER: {
    question: "Other Questions",
    keywords: [],
    answer:
      "Have another question? Type your inquiry below, or choose Talk to Staff if you need help from a team member."
  }
};

// ---------- Per-user State ----------
const userState = new Map();

const STATE_TTL_MS = 24 * 60 * 60 * 1000;

function setState(userId, stage) {
  userState.set(userId, {
    stage,
    at: Date.now()
  });
}

function getStage(userId) {
  const state = userState.get(userId);

  if (!state) return null;

  if (Date.now() - state.at > STATE_TTL_MS) {
    userState.delete(userId);
    return null;
  }

  return state.stage;
}

function clearState(userId) {
  userState.delete(userId);
}

// ---------- Duplicate Event Protection ----------
const seenMessageIds = new Set();

function isDuplicate(messageId) {
  if (!messageId) return false;

  if (seenMessageIds.has(messageId)) {
    return true;
  }

  seenMessageIds.add(messageId);

  if (seenMessageIds.size > 500) {
    const oldestId = seenMessageIds.values().next().value;
    seenMessageIds.delete(oldestId);
  }

  return false;
}

// ---------- Messenger Send API ----------
async function sendMessage(recipientId, message) {
  if (!PAGE_ACCESS_TOKEN) {
    throw new Error("Missing PAGE_ACCESS_TOKEN in .env");
  }

  const url =
    `https://graph.facebook.com/${GRAPH_API_VERSION}/me/messages`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${PAGE_ACCESS_TOKEN}`
    },
    body: JSON.stringify({
      recipient: {
        id: recipientId
      },
      messaging_type: "RESPONSE",
      message
    })
  });

  const result = await response.json();

  if (!response.ok) {
    console.error(
      "Messenger API error:",
      JSON.stringify(result)
    );

    throw new Error(
      result.error?.message ||
      `Send failed (${response.status})`
    );
  }

  return result;
}

// ---------- Message Builders ----------
async function showFAQs(recipientId) {
  const quickReplies = Object.entries(faqs).map(
    ([payload, faq]) => ({
      content_type: "text",
      title: faq.question,
      payload
    })
  );

  quickReplies.push({
    content_type: "text",
    title: "Talk to Staff",
    payload: "TALK_TO_STAFF"
  });

  await sendMessage(recipientId, {
    text:
      "What would you like to know about Elsewhere Cafe? Choose a topic below.",
    quick_replies: quickReplies
  });
}

async function sendWelcome(recipientId) {
  await sendMessage(recipientId, {
    text:
      "Welcome to Elsewhere Cafe! ☕✨\n\n" +
      "Hi! I'm the Elsewhere Cafe virtual assistant. " +
      "I can help with menu questions, opening hours, location, " +
      "reservations, and other inquiries.\n\n" +
      "(Demo notice: some information is sample content and will be updated with the cafe's confirmed details.)"
  });

  await showFAQs(recipientId);
}

async function sendMoreOptions(recipientId) {
  await sendMessage(recipientId, {
    text: "Would you like help with anything else?",
    quick_replies: [
      {
        content_type: "text",
        title: "More FAQs",
        payload: "SHOW_FAQS"
      },
      {
        content_type: "text",
        title: "Talk to Staff",
        payload: "TALK_TO_STAFF"
      }
    ]
  });
}

async function handleFAQ(recipientId, payload) {

  if (payload === "TALK_TO_STAFF") {
    setState(recipientId, "awaiting_concern");

    await sendMessage(recipientId, {
      text:
        "Of course! Please type your name and question or concern. " +
        "A member of the Elsewhere Cafe team can follow up with you."
    });

    return;
  }

  if (payload === "GET_STARTED" || payload === "SHOW_FAQS") {
    clearState(recipientId);

    if (payload === "GET_STARTED") {
      await sendWelcome(recipientId);
    } else {
      await showFAQs(recipientId);
    }

    return;
  }

  // Order Online - clickable website button
  if (payload === "FAQ_ORDER") {
    clearState(recipientId);

    await sendMessage(recipientId, {
      attachment: {
        type: "template",
        payload: {
          template_type: "button",
          text: "Ready to order from Elsewhere Cafe? ☕",
          buttons: [
            {
              type: "web_url",
              url: "http://pdatsi.com/",
              title: "Order Online"
            }
          ]
        }
      }
    });

    await sendMoreOptions(recipientId);
    return;
  }

  // Normal FAQ handling
  const faq = faqs[payload];

  if (!faq) {
    await showFAQs(recipientId);
    return;
  }

  if (payload === "FAQ_OTHER") {
    setState(recipientId, "awaiting_concern");
  } else {
    clearState(recipientId);
  }

  await sendMessage(recipientId, {
    text: `${faq.answer}\n\nThanks for contacting Elsewhere Cafe!`
  });

  if (payload !== "FAQ_OTHER") {
    await sendMoreOptions(recipientId);
  }
}

// ---------- Text Matching ----------
const GREETING_RE =
  /^(hi|hello|hey|hii+|helloo+)(\s+elsewhere cafe)?[!.? ]*$/i;

const GOODBYE_RE =
  /^(bye|goodbye|good bye|see you|see ya|that's all|thats all)[!.? ]*$/i;

const MENU_RE =
  /^(faq|faqs|menu|help|more faqs)[!.? ]*$/i;

function findFaqPayload(text) {
  const clean = text
    .replace(/[!.?]+$/g, "")
    .trim();

  for (const [payload, faq] of Object.entries(faqs)) {
    if (faq.question.toLowerCase() === clean) {
      return payload;
    }
  }

  for (const [payload, faq] of Object.entries(faqs)) {
    if (
      faq.keywords.some((keyword) =>
        clean.includes(keyword)
      )
    ) {
      return payload;
    }
  }

  return null;
}

// ---------- Handle Incoming Text ----------
async function handleText(senderId, rawText) {
  const text = rawText.trim().toLowerCase();

  if (GREETING_RE.test(text)) {
    clearState(senderId);
    return sendWelcome(senderId);
  }

  if (GOODBYE_RE.test(text)) {
    clearState(senderId);

    return sendMessage(senderId, {
      text:
        "Thanks for visiting Elsewhere Cafe! ☕ " +
        "We hope to see you soon. Feel free to message us again anytime."
    });
  }

  if (MENU_RE.test(text)) {
    clearState(senderId);
    return showFAQs(senderId);
  }

  const stage = getStage(senderId);

  // Staff is expected to follow up manually.
  if (stage === "with_staff") {
    return;
  }

  // User was asked to provide a concern.
  if (stage === "awaiting_concern") {
    setState(senderId, "with_staff");

    return sendMessage(senderId, {
      text:
        "Thank you! We've received your message. " +
        "A member of the Elsewhere Cafe team can follow up here. " +
        'Type "menu" anytime to see the FAQs again.'
    });
  }

  // Match FAQ by topic or keyword.
  const payload = findFaqPayload(text);

  if (payload) {
    return handleFAQ(senderId, payload);
  }

  // Fallback response.
  return sendMessage(senderId, {
    text:
      "Thanks for messaging Elsewhere Cafe! " +
      "I'm not sure how to answer that yet. " +
      "Please choose an FAQ below or select Talk to Staff for assistance.",
    quick_replies: [
      {
        content_type: "text",
        title: "FAQs",
        payload: "SHOW_FAQS"
      },
      {
        content_type: "text",
        title: "Talk to Staff",
        payload: "TALK_TO_STAFF"
      }
    ]
  });
}

// ---------- Webhook Verification ----------
app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (
    mode === "subscribe" &&
    token === VERIFY_TOKEN
  ) {
    console.log("Webhook verified successfully!");

    return res
      .status(200)
      .send(challenge);
  }

  return res.sendStatus(403);
});

// ---------- Incoming Messenger Events ----------
app.post("/webhook", (req, res) => {

  // Respond immediately so Meta does not retry.
  res.status(200).send("EVENT_RECEIVED");

  if (DEBUG_WEBHOOK) {
    console.log(
      "INCOMING WEBHOOK:",
      JSON.stringify(req.body, null, 2)
    );
  }

  if (req.body.object !== "page") {
    return;
  }

  for (const entry of req.body.entry || []) {
    for (const event of entry.messaging || []) {
      const senderId = event.sender?.id;

      if (!senderId) continue;

      // Ignore the Page's own messages.
      if (event.message?.is_echo) continue;

      // Ignore delivery and read receipts.
      if (event.delivery || event.read) continue;

      // Ignore duplicate events.
      if (isDuplicate(event.message?.mid)) {
        continue;
      }

      // Get Started and other postbacks.
      if (event.postback) {
        handleFAQ(
          senderId,
          event.postback.payload
        ).catch((error) =>
          console.error(
            "Postback error:",
            error.message
          )
        );

        continue;
      }

      // FAQ quick replies.
      if (event.message?.quick_reply?.payload) {
        handleFAQ(
          senderId,
          event.message.quick_reply.payload
        ).catch((error) =>
          console.error(
            "Quick reply error:",
            error.message
          )
        );

        continue;
      }

      // Typed text.
      if (event.message?.text) {
        handleText(
          senderId,
          event.message.text
        ).catch((error) =>
          console.error(
            "Text error:",
            error.message
          )
        );

        continue;
      }

      // Stickers, images, etc.
      if (
        event.message?.attachments &&
        getStage(senderId) !== "with_staff"
      ) {
        showFAQs(senderId).catch((error) =>
          console.error(
            "Attachment error:",
            error.message
          )
        );
      }
    }
  }
});

// ---------- Get Started Button Setup ----------
async function configureGetStartedButton() {
  if (!PAGE_ACCESS_TOKEN) {
    console.error(
      "Cannot configure Get Started: PAGE_ACCESS_TOKEN is missing."
    );

    return;
  }

  const url =
    `https://graph.facebook.com/${GRAPH_API_VERSION}/me/messenger_profile`;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${PAGE_ACCESS_TOKEN}`
      },
      body: JSON.stringify({
        get_started: {
          payload: "GET_STARTED"
        }
      })
    });

    const result = await response.json();

    console.log(
      "Get Started setup status:",
      response.status
    );

    console.log(
      "Get Started setup result:",
      JSON.stringify(result)
    );

  } catch (error) {
    console.error(
      "Get Started setup error:",
      error.message
    );
  }
}

// ---------- Basic Route ----------
app.get("/", (req, res) => {
  res
    .status(200)
    .send("Elsewhere Cafe Messenger chatbot is running!");
});

// ---------- Start Server ----------
app.listen(PORT, () => {
  console.log(
    `Elsewhere Cafe chatbot server running on port ${PORT}`
  );

  if (!PAGE_ACCESS_TOKEN) {
    console.warn(
      "PAGE_ACCESS_TOKEN is not set yet. Webhook verification can work, but bot replies cannot be sent."
    );
  }

  if (SETUP_GET_STARTED) {
    console.log(
      "SETUP_GET_STARTED is enabled: configuring the Get Started button..."
    );

    configureGetStartedButton();
  }
});