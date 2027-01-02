/**
 * The change of the demo's pull request #42, file by file. Each `diff` covers its whole file, so
 * the patch and both versions of the file are read from it.
 */
export interface DemoChangedFile {
  readonly path: string;
  /** Unified diff lines: a space, `-` or `+`, then the line. */
  readonly diff: string;
}

export const DEMO_CHANGED_FILES: ReadonlyArray<DemoChangedFile> = [
  {
    path: "src/checkout/CheckoutPage.tsx",
    diff: ` import { Button } from "../ui/Button";
 import { Card } from "../ui/Card";
 import { useCart } from "../cart/useCart";
 import { formatPrice } from "../lib/formatPrice";
 import { PaymentForm } from "./PaymentForm";
 
 export function CheckoutPage() {
   const cart = useCart();
 
   return (
-    <main style={{ background: "#ffffff", color: "#111827" }}>
-      <h1 style={{ color: "#111827" }}>Checkout</h1>
-      <Card style={{ background: "#f9fafb", borderColor: "#e5e7eb" }}>
+    <main className="bg-surface text-foreground">
+      <h1 className="text-foreground">Checkout</h1>
+      <Card className="bg-surface-raised border-border-subtle">
         {cart.lines.map((line) => (
-          <div key={line.id} style={{ borderBottom: "1px solid #e5e7eb" }}>
-            <span style={{ color: "#111827" }}>{line.name}</span>
-            <span style={{ color: "#6b7280" }}>x{line.quantity}</span>
-            <span style={{ color: "#111827" }}>{formatPrice(line.total)}</span>
+          <div key={line.id} className="border-b border-border-subtle">
+            <span className="text-foreground">{line.name}</span>
+            <span className="text-muted">x{line.quantity}</span>
+            <span className="text-foreground">{formatPrice(line.total)}</span>
           </div>
         ))}
-        <p style={{ color: "#6b7280" }}>Shipping: {formatPrice(cart.shipping)}</p>
-        <p style={{ color: "#111827" }}>Total: {formatPrice(cart.total)}</p>
+        <p className="text-muted">Shipping: {formatPrice(cart.shipping)}</p>
+        <p className="text-foreground">Total: {formatPrice(cart.total)}</p>
       </Card>
-      <section style={{ background: "#f9fafb" }}>
-        <h2 style={{ color: "#111827" }}>Delivery</h2>
-        <p style={{ color: "#6b7280" }}>{cart.address}</p>
+      <section className="bg-surface-raised">
+        <h2 className="text-foreground">Delivery</h2>
+        <p className="text-muted">{cart.address}</p>
       </section>
-      <Card style={{ background: "#f9fafb", borderColor: "#e5e7eb" }}>
-        <h2 style={{ color: "#111827" }}>Payment</h2>
+      <Card className="bg-surface-raised border-border-subtle">
+        <h2 className="text-foreground">Payment</h2>
         <PaymentForm />
       </Card>
-      <footer style={{ color: "#6b7280" }}>
-        <Button style={{ background: "#2563eb", color: "#ffffff" }} disabled={cart.isEmpty} onPress={cart.pay}>
+      <footer className="text-muted">
+        <Button
+          className="bg-accent text-on-accent"
+          disabled={cart.isEmpty}
+          onPress={cart.pay}
+        >
           Pay {formatPrice(cart.total)}
         </Button>
-        <a href="/cart" style={{ color: "#2563eb" }}>Back to the cart</a>
-        <small style={{ color: "#6b7280" }}>Taxes included</small>
+        <a href="/cart" className="text-accent">
+          Back to the cart
+        </a>
+        <small className="text-muted">Taxes included</small>
       </footer>
     </main>
   );
 }`,
  },
  {
    path: "src/checkout/PaymentForm.tsx",
    diff: ` import { Field } from "../ui/Field";
 import { usePayment } from "./usePayment";
 
 export function PaymentForm() {
   const payment = usePayment();
 
   return (
-    <form onSubmit={payment.submit} style={{ background: "#ffffff" }}>
-      <Field label="Card number" style={{ borderColor: "#e5e7eb" }} {...payment.field("number")} />
-      <Field label="Expiry date" style={{ borderColor: "#e5e7eb" }} {...payment.field("expiry")} />
-      <Field label="Security code" style={{ borderColor: "#e5e7eb" }} {...payment.field("code")} />
-      {payment.error ? <p style={{ color: "#dc2626" }}>{payment.error}</p> : null}
-      <label style={{ color: "#6b7280" }}>
-        <input type="checkbox" style={{ accentColor: "#2563eb" }} {...payment.saveCard} />
+    <form onSubmit={payment.submit} className="bg-surface-raised">
+      <Field label="Card number" className="border-border-subtle" {...payment.field("number")} />
+      <Field label="Expiry date" className="border-border-subtle" {...payment.field("expiry")} />
+      <Field label="Security code" className="border-border-subtle" {...payment.field("code")} />
+      {payment.error ? <p className="text-negative">{payment.error}</p> : null}
+      <label className="text-muted">
+        <input type="checkbox" className="accent-accent" {...payment.saveCard} />
         Save this card
       </label>
-      <p style={{ color: "#6b7280" }}>Your card is charged when the order ships.</p>
-      <a href="/help/payment" style={{ color: "#2563eb" }}>Payment help</a>
+      <hr className="border-border-subtle" />
+      <p className="text-muted">Your card is charged when the order ships.</p>
+      <a href="/help/payment" className="text-accent">
+        Payment help
+      </a>
     </form>
   );
 }`,
  },
  {
    path: "src/theme/tokens.ts",
    diff: ` export const tokens = {
   surface: { light: "#ffffff", dark: "#0b0f19" },
   foreground: { light: "#111827", dark: "#f3f4f6" },
   muted: { light: "#6b7280", dark: "#9ca3af" },
   accent: { light: "#2563eb", dark: "#60a5fa" },
   onAccent: { light: "#ffffff", dark: "#0b0f19" },
   negative: { light: "#dc2626", dark: "#f87171" },
+
+  // Cards that sit above the page, such as the payment card.
+  surfaceRaised: { light: "#f9fafb", dark: "#151b28" },
+
+  // Hairlines around cards and between their rows.
+  borderSubtle: { light: "#e5e7eb", dark: "#273043" },
 };`,
  },
];
