import { useEffect, useMemo, useState } from "react";
import { Form, useActionData, useLoaderData, useNavigation } from "react-router";
import PropTypes from "prop-types";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import styles from "./_index/styles.module.css";

const DEFAULT_ACCENT_COLOR = "#6D28D9";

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

const placementOptions = [
  { key: "enableCartPage", label: "Cart Page", icon: "cart" },
  { key: "enableCartDrawer", label: "Cart Drawer", icon: "cart" },
  { key: "enableTopBar", label: "Top Bar", icon: "arrow" },
  { key: "enableProductPage", label: "Product Page", icon: "tag" },
];

const cartPositions = [
  { label: "Above Cart Summary", value: "above_summary" },
  { label: "Inside Cart Summary", value: "inside_summary" },
  { label: "Above Checkout Button", value: "above_checkout" },
  { label: "Below Checkout Button", value: "below_checkout" },
  { label: "Full Width Below Cart Title", value: "below_cart_title" },
];

const validCartPositions = new Set(cartPositions.map((option) => option.value));

const currencies = ["USD", "INR", "EUR", "GBP", "CAD", "AUD"];
const fontSizes = ["12px", "14px", "16px", "18px"];
const fontFamilies = ["Inter", "Poppins", "Nunito", "Roboto", "Arial"];
const radii = ["8px", "12px", "16px", "20px", "24px"];

const settingsPropType = PropTypes.shape({
  enabled: PropTypes.bool.isRequired,
  enableCartPage: PropTypes.bool.isRequired,
  enableCartDrawer: PropTypes.bool.isRequired,
  enableTopBar: PropTypes.bool.isRequired,
  enableProductPage: PropTypes.bool.isRequired,
  cartPagePosition: PropTypes.string.isRequired,
  goalAmount: PropTypes.oneOfType([PropTypes.number, PropTypes.string]).isRequired,
  currency: PropTypes.string.isRequired,
  progressMessage: PropTypes.string.isRequired,
  unlockedMessage: PropTypes.string.isRequired,
  backgroundColor: PropTypes.string.isRequired,
  accentColor: PropTypes.string.isRequired,
  textColor: PropTypes.string.isRequired,
  fontSize: PropTypes.string.isRequired,
  fontFamily: PropTypes.string.isRequired,
  borderRadius: PropTypes.string.isRequired,
});

const updatePropType = PropTypes.func.isRequired;

function serializeSettings(settings) {
  const cartPagePosition = validCartPositions.has(settings?.cartPagePosition)
    ? settings.cartPagePosition
    : defaults.cartPagePosition;

  return {
    ...defaults,
    ...settings,
    cartPagePosition,
    goalAmount: Number(settings?.goalAmount ?? defaults.goalAmount),
  };
}

function toClientSettings(record) {
  if (!record) return defaults;
  return serializeSettings(record);
}

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const settings = await prisma.freeShippingSettings.findUnique({
    where: { shop: session.shop },
  });

  return {
    shop: session.shop,
    settings: toClientSettings(settings),
  };
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();
  const payload = JSON.parse(String(formData.get("settings") || "{}"));
  const settings = serializeSettings(payload);

  const saved = await prisma.freeShippingSettings.upsert({
    where: { shop: session.shop },
    update: {
      enabled: Boolean(settings.enabled),
      enableCartPage: Boolean(settings.enableCartPage),
      enableCartDrawer: Boolean(settings.enableCartDrawer),
      enableTopBar: Boolean(settings.enableTopBar),
      enableProductPage: Boolean(settings.enableProductPage),
      cartPagePosition: settings.cartPagePosition,
      goalAmount: Number(settings.goalAmount || 0),
      currency: settings.currency,
      progressMessage: settings.progressMessage,
      unlockedMessage: settings.unlockedMessage,
      backgroundColor: settings.backgroundColor,
      accentColor: settings.accentColor,
      textColor: settings.textColor,
      fontSize: settings.fontSize,
      fontFamily: settings.fontFamily,
      borderRadius: settings.borderRadius,
    },
    create: {
      shop: session.shop,
      enabled: Boolean(settings.enabled),
      enableCartPage: Boolean(settings.enableCartPage),
      enableCartDrawer: Boolean(settings.enableCartDrawer),
      enableTopBar: Boolean(settings.enableTopBar),
      enableProductPage: Boolean(settings.enableProductPage),
      cartPagePosition: settings.cartPagePosition,
      goalAmount: Number(settings.goalAmount || 0),
      currency: settings.currency,
      progressMessage: settings.progressMessage,
      unlockedMessage: settings.unlockedMessage,
      backgroundColor: settings.backgroundColor,
      accentColor: settings.accentColor,
      textColor: settings.textColor,
      fontSize: settings.fontSize,
      fontFamily: settings.fontFamily,
      borderRadius: settings.borderRadius,
    },
  });

  return {
    ok: true,
    settings: toClientSettings(saved),
  };
};

function AppIcon() {
  return (
    <div className={styles.appIcon} aria-hidden="true">
      <span />
    </div>
  );
}

function TruckIcon() {
  return (
    <span className={styles.truckIcon} aria-hidden="true">
      <span />
    </span>
  );
}

function Toggle({ checked, label, onChange }) {
  return (
    <button
      type="button"
      className={`${styles.toggle} ${checked ? styles.toggleOn : ""}`}
      aria-label={label}
      aria-pressed={checked}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

Toggle.propTypes = {
  checked: PropTypes.bool.isRequired,
  label: PropTypes.string.isRequired,
  onChange: PropTypes.func.isRequired,
};

function Field({ label, children }) {
  return (
    <label className={styles.field}>
      <span>{label}</span>
      {children}
    </label>
  );
}

Field.propTypes = {
  label: PropTypes.string.isRequired,
  children: PropTypes.node.isRequired,
};

function formatAmount(value, currency) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(Number(value || 0));
  } catch (_error) {
    return `${currency} ${Number(value || 0).toFixed(0)}`;
  }
}

function renderMessage(template, values) {
  return String(template || "")
    .replaceAll("{remaining_amount}", values.remainingAmount)
    .replaceAll("{cart_total}", values.cartTotal)
    .replaceAll("{goal_amount}", values.goalAmount);
}

function getPreviewProgressGradient(progress, accentColor) {
  if (progress >= 100) return "linear-gradient(90deg, #16A34A, #22C55E)";

  const safeAccent = String(accentColor || DEFAULT_ACCENT_COLOR).trim() || DEFAULT_ACCENT_COLOR;
  return `linear-gradient(90deg, ${safeAccent}, ${safeAccent})`;
}

function Header() {
  return (
    <header className={styles.header}>
      <div className={styles.headerTitle}>
        <AppIcon />
        <h1>Free Shipping Bar By Exaalgia</h1>
      </div>
      <button className={styles.menuButton} type="button" aria-label="More actions">
        <span />
        <span />
        <span />
      </button>
    </header>
  );
}

function QuickEnable({ settings, update }) {
  return (
    <section className={styles.card}>
      <div className={styles.cardTitle}>
        <h2>1. Quick Enable</h2>
      </div>
      <div className={styles.enableRow}>
        <div>
          <h3>Enable Free Shipping Bar</h3>
          <p>When enabled, the progress bar will automatically appear on Cart Page or Cart Drawer based on your settings.</p>
        </div>
        <div className={styles.enableControls}>
          <span className={`${styles.statusBadge} ${settings.enabled ? styles.active : styles.inactive}`}>
            {settings.enabled ? "Active" : "Inactive"}
          </span>
          <Toggle checked={settings.enabled} label="Enable Free Shipping Bar" onChange={(value) => update("enabled", value)} />
        </div>
      </div>
    </section>
  );
}

QuickEnable.propTypes = {
  settings: settingsPropType.isRequired,
  update: updatePropType,
};

function Placement({ settings, update }) {
  return (
    <section className={styles.card}>
      <div className={styles.cardTitle}>
        <h2>2. Placement</h2>
        <p>Show Progress Bar On</p>
      </div>
      <div className={styles.placementGrid}>
        {placementOptions.map((option) => (
          <div className={styles.placementOption} key={option.key}>
            <span className={`${styles.placementIcon} ${styles[option.icon]}`} aria-hidden="true" />
            <span>{option.label}</span>
            <Toggle checked={settings[option.key]} label={`${option.label} placement`} onChange={(value) => update(option.key, value)} />
          </div>
        ))}
      </div>
      <p className={styles.note}>Recommended: <strong>Cart Page</strong> and <strong>Cart Drawer</strong></p>
      <Field label="Cart Page Position">
        <select value={settings.cartPagePosition} onChange={(event) => update("cartPagePosition", event.target.value)}>
          {cartPositions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>
    </section>
  );
}

Placement.propTypes = {
  settings: settingsPropType.isRequired,
  update: updatePropType,
};

function GoalMessage({ settings, update }) {
  return (
    <section className={styles.card}>
      <div className={styles.cardTitle}>
        <h2>3. Goal &amp; Message</h2>
      </div>
      <div className={styles.twoFields}>
        <Field label="Goal Amount">
          <input type="number" min="0" step="0.01" value={settings.goalAmount} onChange={(event) => update("goalAmount", event.target.value)} />
        </Field>
        <Field label="Currency">
          <select value={settings.currency} onChange={(event) => update("currency", event.target.value)}>
            {currencies.map((currency) => (
              <option key={currency} value={currency}>
                {currency}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Progress Message">
        <input value={settings.progressMessage} onChange={(event) => update("progressMessage", event.target.value)} />
      </Field>
      <Field label="Unlocked Message">
        <input value={settings.unlockedMessage} onChange={(event) => update("unlockedMessage", event.target.value)} />
      </Field>
      <p className={styles.helpText}>Supports: {"{remaining_amount}"}, {"{cart_total}"}, {"{goal_amount}"}</p>
    </section>
  );
}

GoalMessage.propTypes = {
  settings: settingsPropType.isRequired,
  update: updatePropType,
};

function ColorField({ label, value, onChange }) {
  return (
    <Field label={label}>
      <span className={styles.colorField}>
        <input type="color" value={value} onChange={(event) => onChange(event.target.value)} />
        <input type="text" value={value} onChange={(event) => onChange(event.target.value)} />
      </span>
    </Field>
  );
}

ColorField.propTypes = {
  label: PropTypes.string.isRequired,
  value: PropTypes.string.isRequired,
  onChange: PropTypes.func.isRequired,
};

function Appearance({ settings, update }) {
  return (
    <section className={styles.card}>
      <div className={styles.cardTitle}>
        <h2>4. Appearance</h2>
      </div>
      <div className={styles.twoFields}>
        <ColorField label="Background Color" value={settings.backgroundColor} onChange={(value) => update("backgroundColor", value)} />
        <ColorField label="Text Color" value={settings.textColor} onChange={(value) => update("textColor", value)} />
      </div>
      <div className={styles.appearanceControls}>
        <Field label="Font Size">
          <select value={settings.fontSize} onChange={(event) => update("fontSize", event.target.value)}>
            {fontSizes.map((size) => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
        </Field>
        <div className={styles.fontFamilyField}>
          <span>Font Family</span>
          <div className={styles.fontPills}>
            {fontFamilies.slice(0, 4).map((family) => (
              <button
                type="button"
                key={family}
                className={settings.fontFamily === family ? styles.fontPillActive : ""}
                onClick={() => update("fontFamily", family)}
              >
                {family}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className={styles.compactAdvanced}>
        <ColorField label="Accent Color" value={settings.accentColor} onChange={(value) => update("accentColor", value)} />
        <Field label="Border Radius">
          <select value={settings.borderRadius} onChange={(event) => update("borderRadius", event.target.value)}>
            {radii.map((radius) => (
              <option key={radius} value={radius}>{radius}</option>
            ))}
          </select>
        </Field>
      </div>
    </section>
  );
}

Appearance.propTypes = {
  settings: settingsPropType.isRequired,
  update: updatePropType,
};

function LivePreview({ settings }) {
  const cartTotal = Math.min(Number(settings.goalAmount || 0) * 0.6, Number(settings.goalAmount || 0));
  const remaining = Math.max(Number(settings.goalAmount || 0) - cartTotal, 0);
  const progress = Number(settings.goalAmount || 0) > 0 ? Math.min((cartTotal / Number(settings.goalAmount || 0)) * 100, 100) : 0;
  const values = {
    remainingAmount: formatAmount(remaining, settings.currency),
    cartTotal: formatAmount(cartTotal, settings.currency),
    goalAmount: formatAmount(settings.goalAmount, settings.currency),
  };
  const message = renderMessage(settings.progressMessage, values);

  const cardStyle = {
    "--preview-bg": settings.backgroundColor,
    "--preview-accent": settings.accentColor,
    "--preview-progress-gradient": getPreviewProgressGradient(progress, settings.accentColor),
    "--preview-text": settings.textColor,
    "--preview-radius": settings.borderRadius,
    fontFamily: settings.fontFamily,
    fontSize: settings.fontSize,
  };

  return (
    <section className={`${styles.card} ${styles.previewCard}`}>
      <div className={styles.cardTitle}>
        <h2>5. Live Preview</h2>
      </div>
      <div className={styles.previewGrid}>
        <div>
          <h3>Cart Page / Cart Drawer Progress Card</h3>
          <div className={styles.cartPreview} style={cardStyle}>
            <TruckIcon />
            <div className={styles.previewCopy}>
              <strong>{message}</strong>
              <div className={styles.previewTrack}>
                <span style={{ width: `${progress}%` }} />
              </div>
              <div className={styles.previewAmounts}>
                <span>{values.cartTotal}</span>
                <span>{values.goalAmount} goal</span>
              </div>
            </div>
          </div>
        </div>
        <div>
          <h3>Top Bar Preview</h3>
          <div className={styles.topPreview} style={cardStyle}>
            <TruckIcon />
            <span>{message}</span>
            <div className={styles.topPreviewTrack}>
              <span style={{ width: `${progress}%` }} />
            </div>
            <strong>{values.cartTotal} / {values.goalAmount}</strong>
          </div>
        </div>
      </div>
    </section>
  );
}

LivePreview.propTypes = {
  settings: settingsPropType.isRequired,
};

export default function Index() {
  const { settings: loadedSettings, shop } = useLoaderData();
  const actionData = useActionData();
  const navigation = useNavigation();
  const shopify = useAppBridge();
  const [settings, setSettings] = useState(loadedSettings);
  const isSaving = navigation.state === "submitting";

  useEffect(() => {
    if (actionData?.ok) {
      setSettings(actionData.settings);
      shopify.toast?.show?.("Settings saved.");
    }
  }, [actionData, shopify]);

  const serializedSettings = useMemo(() => JSON.stringify(serializeSettings(settings)), [settings]);

  const update = (key, value) => {
    setSettings((current) => ({
      ...current,
      [key]: key === "goalAmount" ? value : value,
    }));
  };

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <Header />
        <div className={styles.contentArea}>
          {actionData?.ok ? <div className={styles.successBanner}>Settings saved successfully.</div> : null}
          <Form method="post" className={styles.form}>
            <input type="hidden" name="settings" value={serializedSettings} />
            <div className={styles.grid}>
              <QuickEnable settings={settings} update={update} />
              <Placement settings={settings} update={update} />
              <GoalMessage settings={settings} update={update} />
              <Appearance settings={settings} update={update} />
              <LivePreview settings={settings} />
            </div>
            <div className={styles.actions}>
              <a href={`https://${shop}/cart`} target="_blank" rel="noreferrer" className={styles.secondaryButton}>
                Preview on Store
              </a>
              <button type="submit" className={styles.primaryButton} disabled={isSaving}>
                {isSaving ? "Saving..." : "Save Settings"}
              </button>
            </div>
          </Form>
        </div>
      </div>
    </main>
  );
}

export function ErrorBoundary() {
  return boundary.error({ status: 500, statusText: "Dashboard failed to load" });
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};
