/**
 * Runs inside the application page, only after the user clicks in the popup.
 * Each function is injected on its own, so it must not use anything outside its own body.
 */
import type { DetectedForm, FormField } from "@job-agent/core/form";

export interface PageInfo { form: DetectedForm | null; title: string; company: string }

export function readPage(): PageInfo {
  const text = (node: Element | null | undefined) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
  const visible = (el: HTMLElement) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  const controls = (form: ParentNode) => [...form.querySelectorAll<Control>("input, textarea, select")];

  const labelOf = (el: Control): string => {
    const choice = el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio");
    // Lever keeps the question beside the field instead of in a label.
    const question = choice ? "" : text(el.closest(".application-question")?.querySelector(".application-label"));
    if (question) return question.slice(0, 2000);
    // Upload buttons are labelled "Attach", and the group around them says what to attach.
    const upload = el.type === "file" ? el.closest("[role=group][aria-labelledby]")?.getAttribute("aria-labelledby") : null;
    if (upload && document.getElementById(upload)) return text(document.getElementById(upload)).slice(0, 2000);
    const byId = (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean).map((id) => text(document.getElementById(id))).join(" ");
    const wrapping = el.closest("label")?.cloneNode(true) as HTMLElement | undefined;
    wrapping?.querySelectorAll("select, textarea, option").forEach((n) => n.remove());
    return (text(el.labels?.[0] && !el.closest("label") ? el.labels[0] : null) || byId || text(wrapping) || el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.name || "").slice(0, 2000);
  };
  const groupLabel = (el: Control): string => {
    const group = el.closest("fieldset, [role=radiogroup], [role=group]");
    const named = group?.getAttribute("aria-labelledby");
    const question = text(el.closest(".application-question")?.querySelector(".application-label"));
    return (question || text(group?.querySelector("legend")) || (named ? text(document.getElementById(named)) : "") || group?.getAttribute("aria-label") || el.name).slice(0, 2000);
  };

  const describe = (form: HTMLElement): FormField[] => {
    const fields: FormField[] = [];
    const radios = new Set<string>();
    for (const el of controls(form)) {
      const kind = el instanceof HTMLInputElement ? el.type : el instanceof HTMLSelectElement ? "select" : "textarea";
      if (el.disabled || ["hidden", "submit", "button", "reset", "image", "password", "search"].includes(kind)) continue;
      // Helper inputs that page scripts use for themselves.
      if (/captcha-response/.test(el.name) || (kind !== "file" && el.getAttribute("aria-hidden") === "true")) continue;
      if (kind === "file" && !el.name && !el.id && !labelOf(el)) continue;
      // File inputs are usually hidden behind a styled button. Other hidden fields are often bot traps.
      if (kind !== "file" && !visible(el) && !el.labels?.[0]?.getClientRects().length) continue;
      const id = `ja-${fields.length}`;
      const required = el.required || el.getAttribute("aria-required") === "true" || (kind === "file" && el.closest("[role=group]")?.getAttribute("aria-required") === "true");

      if (kind === "radio") {
        if (!el.name || radios.has(el.name)) continue;
        radios.add(el.name);
        const all = controls(form).filter((o): o is HTMLInputElement => o instanceof HTMLInputElement && o.type === "radio" && o.name === el.name);
        all.forEach((o) => o.setAttribute("data-job-agent", id));
        fields.push({ id, label: groupLabel(el), type: "radio", required: all.some((o) => o.required) || required, options: all.map((o) => ({ value: o.value, label: labelOf(o).slice(0, 1000) })) });
        continue;
      }
      el.setAttribute("data-job-agent", id);
      const type = el.getAttribute("role") === "combobox" ? "combobox" : (["email", "tel", "url", "number", "date", "checkbox", "file", "select", "textarea"].includes(kind) ? kind : "text") as FormField["type"];
      fields.push({
        id, type, required, label: labelOf(el),
        ...(el instanceof HTMLSelectElement ? { options: [...el.options].filter((o) => o.value).slice(0, 500).map((o) => ({ value: o.value.slice(0, 1000), label: text(o).slice(0, 1000) })) } : {}),
      });
    }
    return fields;
  };

  document.querySelectorAll("[data-job-agent]").forEach((el) => el.removeAttribute("data-job-agent"));
  document.querySelectorAll("[data-job-agent-form]").forEach((el) => el.removeAttribute("data-job-agent-form"));
  const forms = [...document.forms].filter((f) => !f.querySelector("input[type=password]"));
  // Some sites, such as Ashby, do not use a form element at all.
  const largest: HTMLElement | undefined = forms.sort((a, b) => controls(b).length - controls(a).length).find((f) => controls(f).length)
    ?? (document.querySelector("input[type=password]") ? undefined : document.body);
  const fields = largest ? describe(largest) : [];
  largest?.setAttribute("data-job-agent-form", "");

  let posting: { title?: unknown; hiringOrganization?: { name?: unknown } } = {};
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const data = JSON.parse(script.textContent ?? "");
      const found = [data].flat().find((d) => d?.["@type"] === "JobPosting");
      if (found) posting = found;
    } catch { /* Not valid JSON. */ }
  }
  const meta = (name: string) => document.querySelector<HTMLMetaElement>(`meta[property="${name}"]`)?.content ?? "";
  const string = (value: unknown) => (typeof value === "string" ? value : "");
  const captcha = !!document.querySelector(
    'iframe[src*="captcha"], iframe[src*="challenges.cloudflare.com"], textarea[name*="captcha-response"], script[src*="captcha"], script[src*="challenges.cloudflare.com"], .g-recaptcha, .h-captcha, .cf-turnstile',
  );
  return {
    form: fields.length ? { url: location.origin + location.pathname, captcha, fields: fields.slice(0, 200) } : null,
    title: (string(posting.title) || text(document.querySelector("h1")) || document.title || "Untitled job").slice(0, 300),
    company: (string(posting.hiringOrganization?.name) || meta("og:site_name")).slice(0, 200),
  };
}

export interface FileData { name: string; type: string; base64: string }

/** Fills the fields found by readPage and returns the labels of any that did not take their value. */
export async function fillPage(fields: { id: string; label: string; type: string; value: string }[], files: Record<string, FileData>): Promise<string[]> {
  const failed: string[] = [];
  const changed = (el: Element) => { for (const type of ["input", "change"]) el.dispatchEvent(new Event(type, { bubbles: true })); el.dispatchEvent(new FocusEvent("blur")); };
  const setValue = (el: HTMLInputElement, value: string) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set?.call(el, value); };
  const plain = (value: string | null) => (value ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  /** Types into a searchable dropdown and picks the option that says the same thing. */
  const choose = async (el: HTMLInputElement, value: string): Promise<boolean> => {
    const wanted = plain(value);
    const click = (target: Element) => { for (const type of ["mousedown", "mouseup", "click"]) target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 })); };
    // The menu opens on a click on the box, and only then reacts to typing.
    click(el.parentElement ?? el);
    el.focus();
    await new Promise((r) => setTimeout(r, 300));
    setValue(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    for (const deadline = Date.now() + 4000; Date.now() < deadline; await new Promise((r) => setTimeout(r, 200))) {
      const options = [...document.querySelectorAll<HTMLElement>("[role=option]")].filter((o) => o.getClientRects().length > 0);
      const option = options.find((o) => plain(o.textContent) === wanted) ?? options.find((o) => plain(o.textContent).startsWith(`${wanted} `));
      if (!option) continue;
      click(option);
      await new Promise((r) => setTimeout(r, 200));
      el.setAttribute("data-job-agent-choice", plain(option.textContent));
      return true;
    }
    setValue(el, "");
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.blur();
    return false;
  };
  /** Lever clears its location box unless a place is chosen from its list, which writes "Pune, India" as "Pune, Maharashtra, IND". */
  const chooseLocation = async (el: HTMLInputElement, value: string): Promise<boolean> => {
    const parts = value.split(",").map(plain);
    const [city = "", country = ""] = [parts[0], parts.at(-1)];
    el.focus();
    setValue(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    for (const type of ["keydown", "keyup"]) el.dispatchEvent(new KeyboardEvent(type, { key: "a", bubbles: true }));
    for (const deadline = Date.now() + 6000; Date.now() < deadline; await new Promise((r) => setTimeout(r, 200))) {
      const matching = [...document.querySelectorAll<HTMLElement>(".dropdown-location")].filter((o) => {
        const place = (o.textContent ?? "").split(",").map(plain);
        return place[0] === city && !!country && (place.at(-1) === country || place.at(-1) === country.slice(0, 3));
      }).sort((a, b) => a.textContent!.length - b.textContent!.length);
      if (!matching[0]) continue;
      for (const type of ["mousedown", "mouseup", "click"]) matching[0].dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
      await new Promise((r) => setTimeout(r, 300));
      if (!plain(el.value).startsWith(city)) return false;
      el.setAttribute("data-job-agent-choice", plain(el.value));
      return true;
    }
    return false;
  };
  for (const field of fields) {
    const found = [...document.querySelectorAll<HTMLInputElement>(`[data-job-agent="${CSS.escape(field.id)}"]`)];
    const el = found[0];
    if (!field.value && field.type !== "checkbox") continue;
    if (!el) { failed.push(field.label); continue; }

    if (field.type === "checkbox") {
      if (el.checked !== (field.value === "true")) el.click();
      if (el.checked !== (field.value === "true")) failed.push(field.label);
    } else if (field.type === "radio") {
      const option = found.find((o) => o.value === field.value);
      if (option && !option.checked) option.click();
      if (!option?.checked) failed.push(field.label);
    } else if (field.type === "file") {
      const file = files[field.id];
      if (!file) { failed.push(field.label); continue; }
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0))], file.name, { type: file.type }));
      el.files = transfer.files;
      changed(el);
    } else if (field.type === "combobox") {
      if (!(await choose(el, field.value))) failed.push(field.label);
    } else if (el.classList.contains("location-input")) {
      if (!(await chooseLocation(el, field.value))) failed.push(field.label);
    } else {
      // Frameworks such as React replace the value setter on the element, so use the original one.
      setValue(el, field.value);
      changed(el);
      if (el.value.replace(/\r\n/g, "\n") !== field.value.replace(/\r\n/g, "\n")) failed.push(field.label);
    }
  }
  return failed;
}

/** Confirms that the page still holds the approved values. Returns the labels that differ. */
export function verifyPage(url: string, fields: { id: string; label: string; type: string; value: string }[]): string[] {
  if (location.origin + location.pathname !== url) return ["page address"];
  return fields.filter((field) => {
    const found = [...document.querySelectorAll<HTMLInputElement>(`[data-job-agent="${CSS.escape(field.id)}"]`)];
    if (!found.length) return true;
    if (field.type === "checkbox") return found[0]!.checked !== (field.value === "true");
    if (field.type === "radio") return (found.find((o) => o.checked)?.value ?? "") !== field.value;
    if (field.type === "file") return !!field.value && !found[0]!.files?.length;
    if (field.type === "combobox") {
      if (!field.value) return !!found[0]!.value;
      // The chosen option is shown next to the search box, not inside it.
      const choice = found[0]!.getAttribute("data-job-agent-choice") ?? "";
      let box: Element | null = found[0]!;
      for (let i = 0; i < 5 && box; i++) {
        const shown = `${(box as HTMLInputElement).value ?? ""} ${box.textContent ?? ""}`.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ");
        if (choice && shown.includes(choice)) return false;
        box = box.parentElement;
      }
      return true;
    }
    const chosen = found[0]!.getAttribute("data-job-agent-choice");
    if (chosen && field.value) return found[0]!.value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() !== chosen;
    return found[0]!.value.replace(/\r\n/g, "\n") !== field.value.replace(/\r\n/g, "\n");
  }).map((field) => field.label);
}

/** Presses the form's own submit button, so the site's validation still runs. */
export function submitPage(): "submitted" | "invalid" | "no-button" {
  const form = document.querySelector<HTMLFormElement>("[data-job-agent-form]");
  const buttons = form ? [...form.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button:not([type=button]):not([type=reset]), input[type=submit]")] : [];
  const button = buttons.at(-1);
  if (!form || !button || button.disabled) return "no-button";
  if (form instanceof HTMLFormElement && !form.noValidate && !form.reportValidity()) return "invalid";
  button.click();
  return "submitted";
}

/** Scrolls to the submit button for the user, without pressing it. */
export function showSubmit(): void {
  const buttons = [...document.querySelectorAll<HTMLElement>("[data-job-agent-form] button, [data-job-agent-form] input[type=submit]")];
  buttons.findLast((b) => /submit|apply|send/i.test(b.textContent || (b as HTMLInputElement).value))?.scrollIntoView({ block: "center" });
}

/** True when the form is gone and the page says that the application was received. */
export function isConfirmed(): boolean {
  if (document.querySelector("input[type=file]")) return false;
  return /thank(s| you) for (applying|your (application|interest|submission))|application (has been |was |is )?(successfully )?(submitted|received)|(received|submitted) your application/i.test(document.body.innerText);
}
