import prisma from "../db.server";

const defaults = {
  enabled: true,
  enableCartPage: true,
  enableCartDrawer: true,
  enableTopBar: false,
  enableProductPage: false,
  cartPagePosition: "above_checkout",
  goalAmount: 50,
  currency: "USD",
  progressMessage: "Spend {remaining_amount} more to unlock free shipping",
  unlockedMessage: "Free shipping unlocked!",
  backgroundColor: "#FFFFFF",
  accentColor: "#6D28D9",
  textColor: "#111827",
  fontSize: "14px",
  fontFamily: "Inter",
  borderRadius: "16px",
};

function json(data, init = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
      ...(init.headers || {}),
    },
  });
}

function normalize(record) {
  const settings = {
    ...defaults,
    ...(record || {}),
  };

  return {
    enabled: settings.enabled,
    currency: settings.currency,
    goalAmount: settings.goalAmount,
    messageTemplate: settings.progressMessage,
    successMessage: settings.unlockedMessage,
    subtextTemplate: "Add {remaining_amount} more to your cart and we'll cover the shipping!",
    successSubtext: "Your order now qualifies for free shipping.",
    cartPagePosition: settings.cartPagePosition,
    appearance: {
      backgroundColor: settings.backgroundColor,
      accentColor: settings.accentColor,
      textColor: settings.textColor,
      fontSize: settings.fontSize,
      fontFamily: settings.fontFamily,
      borderRadius: settings.borderRadius,
    },
    placements: {
      cartPage: settings.enableCartPage,
      cartDrawer: settings.enableCartDrawer,
      topBar: settings.enableTopBar,
      productPage: settings.enableProductPage,
    },
  };
}

export async function loader({ request }) {
  const url = new URL(request.url);
  const shop = url.searchParams.get("shop");

  if (!shop) {
    return json({ error: "Missing shop" }, { status: 400 });
  }

  const settings = await prisma.freeShippingSettings.findUnique({
    where: { shop },
  });

  return json(normalize(settings));
}
