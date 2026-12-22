import type { AutomationAction, AutomationCondition, Trigger } from "./automations";

export const RECIPES: { key: string; name: string; trigger: Trigger; condition?: AutomationCondition; actions: AutomationAction[] }[] = [
  { key: "highvalue", name: "Alert staff about strong leads", trigger: "lead.high_value", actions: [{ type: "notify_staff", text: "Strong lead: {name}, score {lead_score}" }, { type: "email_owner", text: "{name} looks ready to buy (score {lead_score}). Reply soon." }] },
  { key: "welcome", name: "Welcome new contacts", trigger: "contact.captured", actions: [{ type: "send_message", text: "Thank you, {name}. We have your details and are happy to help with anything else." }] },
  { key: "order", name: "Send order updates", trigger: "order.status_changed", actions: [{ type: "send_message", text: "Hello {name}, your order {order} is now {order_status}." }] },
  { key: "booking", name: "Send booking confirmations", trigger: "booking.confirmed", actions: [{ type: "send_message", text: "Hello {name}, your booking is confirmed for {booking_time}. See you then." }] },
  { key: "feedback", name: "Ask for feedback", trigger: "conversation.resolved", actions: [{ type: "send_message", text: "Thank you for contacting {business}. How did we do? Reply with a number from 1 to 5." }] },
  { key: "idle", name: "Follow up on quiet enquiries", trigger: "conversation.idle", actions: [{ type: "create_task", text: "Check in on an enquiry that went quiet" }] },
  { key: "complaint", name: "Route complaints to a person", trigger: "complaint.detected", actions: [{ type: "handover" }, { type: "add_tag", text: "complaint" }] },
  { key: "quote", name: "Prepare a quotation for new leads", trigger: "lead.created", actions: [{ type: "create_quote" }] },
];
