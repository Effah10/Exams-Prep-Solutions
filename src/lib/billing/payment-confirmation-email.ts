type Confirmation = {
  studentName: string;
  plan: string;
  amount: string;
  reference: string;
  method: string;
  starts: string;
  expires: string;
  appOrigin: string;
  test: boolean;
};

function escape(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]!);
}

export function renderPaymentConfirmationEmail(payment: Confirmation) {
  const origin = new URL(payment.appOrigin);
  if (!["https:", "http:"].includes(origin.protocol)) throw new Error("Invalid app origin");
  const receipt = new URL("/student/payments/receipt/" + encodeURIComponent(payment.reference), origin).href;
  const dashboard = new URL("/student/dashboard", origin).href;
  const help = new URL("/student/help", origin).href;
  const logo = new URL("/brand/exam-prep-solutions-logo-horizontal.png", origin).href;
  const greeting = "Hello " + payment.studentName + ",";
  const title = "Payment successful";
  const rows = [
    ["Plan", payment.plan], ["Amount paid", payment.amount], ["Reference", payment.reference],
    ["Payment method", payment.method], ["Access starts", payment.starts], ["Access expires", payment.expires],
  ];
  const test = payment.test ? "TEST MODE — no real money moved." : "";
  const subject = (payment.test ? "[TEST] " : "") + title + " | Your " +
    payment.plan.replace(/[\r\n]/g, " ") + " plan is active";
  return {
    subject,
    text: [greeting, title, test, ...rows.map(([label,value])=>label+": "+value),
      "No automatic renewal.", "Receipt: "+receipt, "Continue learning: "+dashboard, "Support: "+help].filter(Boolean).join("\n"),
    html: `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
      <body style="margin:0;padding:20px;background:#eef3fb;color:#102348;font:16px/1.55 Arial,sans-serif">
      <main style="max-width:560px;margin:auto;background:#fff;padding:24px;border-top:5px solid #d6a721;border-radius:12px">
      <img width="170" style="max-width:100%;height:auto" alt="Exam Prep Solutions" src="${escape(logo)}">
      <h1 style="color:#106b3c;font-size:25px">${title}</h1><p>${escape(greeting)}</p>
      ${test ? `<strong>${escape(test)}</strong>` : ""}
      <table style="width:100%;border-collapse:collapse;margin:12px 0">${rows.map(([label,value])=>
        `<tr><th scope="row" style="text-align:left;padding:7px;border-bottom:1px solid #dce5f3">${escape(label)}</th><td style="padding:7px;border-bottom:1px solid #dce5f3;overflow-wrap:anywhere">${escape(value)}</td></tr>`).join("")}</table>
      <p>No automatic renewal. Payment processed by Paystack.</p><p><a href="${escape(receipt)}">View receipt</a></p>
      <p><a style="display:inline-block;background:#06254d;color:#fff;padding:10px 15px;border-radius:7px" href="${escape(dashboard)}">Continue learning</a></p>
      <p><a href="${escape(help)}">Contact Exam Prep Solutions support</a></p></main></body></html>`,
  };
}
