"use client";

import type { ApiErrorResponse, ApiResponse } from "@selvanta/shared-types";
import { useState, type FormEvent } from "react";

interface ContactStoreFormProps {
  storeName: string;
  primaryColor: string;
  borderColor: string;
  cardBg: string;
  mutedText: string;
  textColor: string;
}

export function ContactStoreForm({
  storeName,
  primaryColor,
  borderColor,
  cardBg,
  mutedText,
  textColor,
}: ContactStoreFormProps) {
  const [senderName, setSenderName] = useState("");
  const [senderEmail, setSenderEmail] = useState("");
  const [senderPhone, setSenderPhone] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultMessage, setResultMessage] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setResultMessage(null);
    setSubmitting(true);

    try {
      const res = await fetch("/api/storefront/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          senderName: senderName.trim(),
          senderEmail: senderEmail.trim(),
          senderPhone: senderPhone.trim() || undefined,
          message: message.trim(),
        }),
      });
      const json = (await res.json()) as
        | ApiResponse<{ sent: boolean; provider: string }>
        | ApiErrorResponse;

      if (!res.ok || !json.success) {
        setError(
          !json.success && json.error?.message
            ? json.error.message
            : "Unable to send your message right now.",
        );
        return;
      }

      setResultMessage(
        json.data.sent
          ? `Thank you! Your message has been emailed directly to ${storeName}.`
          : `Message received for ${storeName}. (Note: live email delivery requires SMTP or Resend credentials in services/api/.env.)`,
      );
      setSenderName("");
      setSenderEmail("");
      setSenderPhone("");
      setMessage("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send message.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="space-y-4 rounded-2xl border p-6"
      style={{ borderColor, backgroundColor: cardBg }}
    >
      <div>
        <h2 className="font-display text-2xl font-semibold">Send a Message to {storeName}</h2>
        <p className="mt-1 text-xs" style={{ color: mutedText }}>
          Your inquiry is sent directly to this store&apos;s support email with your email as
          Reply-To.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-600"
        >
          {error}
        </div>
      )}

      {resultMessage && (
        <div
          role="status"
          className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-700"
        >
          {resultMessage}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor="contact-name" className="block text-xs font-medium">
            Your Name *
          </label>
          <input
            id="contact-name"
            type="text"
            required
            value={senderName}
            onChange={(e) => setSenderName(e.target.value)}
            placeholder="Ananya Krishnan"
            className="w-full rounded-xl border px-3.5 py-2.5 text-sm focus:outline-none"
            style={{ borderColor, backgroundColor: "transparent", color: textColor }}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="contact-email" className="block text-xs font-medium">
            Your Email *
          </label>
          <input
            id="contact-email"
            type="email"
            required
            value={senderEmail}
            onChange={(e) => setSenderEmail(e.target.value)}
            placeholder="you@example.com"
            className="w-full rounded-xl border px-3.5 py-2.5 text-sm focus:outline-none"
            style={{ borderColor, backgroundColor: "transparent", color: textColor }}
          />
        </div>
      </div>

      <div className="space-y-1">
        <label htmlFor="contact-phone" className="block text-xs font-medium">
          Phone / WhatsApp (optional)
        </label>
        <input
          id="contact-phone"
          type="tel"
          value={senderPhone}
          onChange={(e) => setSenderPhone(e.target.value)}
          placeholder="+919876543210"
          className="w-full rounded-xl border px-3.5 py-2.5 text-sm focus:outline-none"
          style={{ borderColor, backgroundColor: "transparent", color: textColor }}
        />
      </div>

      <div className="space-y-1">
        <label htmlFor="contact-message" className="block text-xs font-medium">
          Message *
        </label>
        <textarea
          id="contact-message"
          rows={4}
          required
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Ask about product sizing, fabric details, shipping, or bulk festive orders..."
          className="w-full rounded-xl border px-3.5 py-2.5 text-sm focus:outline-none"
          style={{ borderColor, backgroundColor: "transparent", color: textColor }}
        />
      </div>

      <button
        type="submit"
        disabled={submitting}
        className="rounded-full px-6 py-2.5 text-xs font-semibold uppercase tracking-wider text-white transition hover:opacity-90 disabled:opacity-50"
        style={{ backgroundColor: primaryColor }}
      >
        {submitting ? "Sending..." : "Send Message"}
      </button>
    </form>
  );
}
