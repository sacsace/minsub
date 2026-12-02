"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { labels } from "@/lib/labels";
import { maxGalleryPhotos, type Entry, type Role } from "@/lib/types";

type Language = keyof typeof labels;
type Label = keyof typeof labels.ko;
type Session = { role: Role; entries: Entry[] };
type Photo = { src: string; caption: string };
const fields = ["title_ko", "title_en", "body_ko", "body_en", "url", "website_links", "location", "location_address", "clients_ko", "clients_en", "facts_ko", "facts_en", "revenue_period"] as const;
const editorGroups = [
  { ko: "����� ����", en: "Title and description", fields: ["title_ko", "title_en", "body_ko", "body_en"] },
  { ko: "������Ʈ�� ��ġ", en: "Websites and location", fields: ["url", "website_links", "location", "location_address"] },
  { ko: "������� ��� ǥ", en: "Clients and summary tables", fields: ["clients_ko", "clients_en", "facts_ko", "facts_en"] },
] as const;
const images = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const attachmentTypes = [...images, "application/pdf"];

class ApiError extends Error {
  constructor(readonly status: number, readonly retryAfter: number) {
    super("Request failed");
  }
}

async function request<T>(path: string, payload?: object): Promise<T> {
  const response = await fetch("/api/" + path, payload ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  } : { cache: "no-store" });
  if (!response.ok) throw new ApiError(response.status, Number(response.headers.get("Retry-After")) || 0);
  return response.json() as Promise<T>;
}

function mapUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && (["maps.app.goo.gl", "maps.google.com"].includes(url.hostname) ||
        (["google.com", "www.google.com"].includes(url.hostname) && url.pathname.startsWith("/maps")) ||
        (url.hostname === "goo.gl" && url.pathname.startsWith("/maps/")))) return url.href;
  } catch {
    // Plain addresses use Maps search.
  }
  return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(value);
}

function mapPreview(value: string) {
  let query: string | null = value;
  if (URL.canParse(value)) {
    const url = new URL(mapUrl(value));
    query = url.searchParams.get("query") ?? url.searchParams.get("q");
    if (!query && url.pathname.startsWith("/maps/place/")) {
      try {
        query = decodeURIComponent(url.pathname.split("/")[3] ?? "").replace(/\+/g, " ");
      } catch {
        query = null;
      }
    }
    if (!query) query = url.pathname.match(/@(-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?)/)?.[1] ?? null;
  }
  return query ? "https://maps.google.com/maps?output=embed&q=" + encodeURIComponent(query) : null;
}

function readAttachment(file: File, allowedTypes: string[] = images) {
  if (file.size > 5 * 1024 * 1024 || !allowedTypes.includes(file.type)) throw new Error("Invalid attachment");
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export default function Portfolio({ admin }: { admin: boolean }) {
  const [language, setLanguage] = useState<Language>("ko");
  const [session, setSession] = useState<Session | null>();
  const [message, setMessage] = useState<Label | "unavailable">();
  const [editing, setEditing] = useState<Entry | "new" | null>(null);
  const [pending, setPending] = useState(false);
  const [location, setLocation] = useState<{ link: string; address?: string } | null>(null);
  const editorDialog = useRef<HTMLDialogElement>(null);
  const mapDialog = useRef<HTMLDialogElement>(null);
  const photoDialog = useRef<HTMLDialogElement>(null);
  const pdfDialog = useRef<HTMLDialogElement>(null);
  const [pdf, setPdf] = useState<{ url: string; caption: string } | null>(null);
  const [photoViewer, setPhotoViewer] = useState<{ photos: Photo[]; index: number } | null>(null);
  const activePhoto = photoViewer?.photos[photoViewer.index];
  const canBrowsePhotos = (photoViewer?.photos.length ?? 0) > 1;
  const [lockedUntil, setLockedUntil] = useState(0);
  const [passwordMessage, setPasswordMessage] = useState<"saved" | "invalid" | "error">();
  const [savingPassword, setSavingPassword] = useState(false);
  const ko = language === "ko";
  const t = labels[language];
  const canEdit = admin && session?.role === "root";
  const canView = Boolean(session && (!admin || canEdit));
  const record = editing && editing !== "new" ? editing : null;

  useEffect(() => {
    if (pdf) return () => URL.revokeObjectURL(pdf.url);
  }, [pdf]);

  function openPdf(document: Photo) {
    const dialog = pdfDialog.current;
    if (!dialog || dialog.open) return;
    const bytes = Uint8Array.from(atob(document.src.split(",", 2)[1]), character => character.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    setPdf({ url, caption: document.caption || "PDF" });
    dialog.showModal();
  }

  function movePhoto(offset: number) {
    setPhotoViewer(viewer => {
      if (!viewer || viewer.photos.length < 2) return viewer;
      const count = viewer.photos.length;
      return { ...viewer, index: (viewer.index + offset + count) % count };
    });
  }

  useEffect(() => {
    const dialog = editorDialog.current;
    if (canEdit && record && !dialog?.open) dialog?.showModal();
    if ((!canEdit || !record) && dialog?.open) dialog.close();
  }, [canEdit, record]);

  useEffect(() => {
    const saved = localStorage.getItem("ms-language") === "en" ? "en" : "ko";
    setLanguage(saved);
    document.documentElement.lang = saved;
    let active = true;
    request<Session>(admin ? "timeline" : "timeline?viewer=1").then(value => {
      if (active) setSession(value);
    }).catch(error => {
      if (!active) return;
      setSession(null);
      if (error instanceof ApiError && error.retryAfter) {
        setLockedUntil(Date.now() + error.retryAfter * 1000);
      } else if (!(error instanceof ApiError && error.status === 401)) {
        setMessage("error");
      }
    });
    return () => { active = false; };
  }, [admin]);

  useEffect(() => {
    if (!lockedUntil) return;
    const timer = window.setTimeout(() => setLockedUntil(0), Math.max(0, lockedUntil - Date.now()));
    return () => window.clearTimeout(timer);
  }, [lockedUntil]);

  function toggleLanguage() {
    const next = language === "ko" ? "en" : "ko";
    setLanguage(next);
    localStorage.setItem("ms-language", next);
    document.documentElement.lang = next;
  }

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || (!admin && lockedUntil)) return;
    const form = event.currentTarget;
    const password = new FormData(form).get("password");
    setPending(true);
    setMessage(undefined);
    try {
      await request("login", { role: admin ? "root" : "viewer", password });
      form.reset();
      setSession(await request<Session>("timeline"));
    } catch (error) {
      form.reset();
      const status = error instanceof ApiError ? error.status : 0;
      if (!admin && error instanceof ApiError && error.retryAfter) {
        setLockedUntil(Date.now() + error.retryAfter * 1000);
      } else {
        setMessage(status === 429 ? "limit" : status === 401 ? "invalid" : status === 503 ? "unavailable" : "error");
      }
    } finally {
      setPending(false);
    }
  }

  async function signOut() {
    if (pending) return;
    setPending(true);
    try {
      await request("logout", {});
      setEditing(null);
      mapDialog.current?.close();
      photoDialog.current?.close();
      pdfDialog.current?.close();
      setSession(null);
      setMessage(undefined);
    } catch {
      setMessage("error");
    } finally {
      setPending(false);
    }
  }

  async function saveViewerPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingPassword) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const password = data.get("viewerPassword");
    if (password !== data.get("confirmPassword")) {
      setPasswordMessage("invalid");
      return;
    }
    setSavingPassword(true);
    setPasswordMessage(undefined);
    try {
      await request("viewer-password", { password });
      form.reset();
      setPasswordMessage("saved");
    } catch (error) {
      setPasswordMessage(error instanceof ApiError && error.status === 400 ? "invalid" : "error");
    } finally {
      setSavingPassword(false);
    }
  }

  async function saveEntry(payload: object) {
    await request("entries", payload);
    setEditing(null);
    setSession(await request<Session>("timeline"));
  }

  async function submitEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    const year = String(data.get("year") ?? "");
    const month = String(data.get("month") ?? "");
    if (month && !year) {
      const yearInput = event.currentTarget.elements.namedItem("year");
      if (yearInput instanceof HTMLInputElement) {
        yearInput.setCustomValidity(ko ? "���� ������ ��� ������ �Է��� �ּ���." : "Enter a year when you select a month.");
        yearInput.reportValidity();
        yearInput.setCustomValidity("");
      }
      return;
    }
    setPending(true);
    setMessage(undefined);
    try {
      const image = data.get("image");
      const photo = image instanceof File && image.size ? await readAttachment(image) : data.has("remove") ? "" : record?.photo ?? "";
      const galleryFiles = data.getAll("gallery").filter((file): file is File => file instanceof File && file.size > 0);
      if (galleryFiles.length > maxGalleryPhotos || galleryFiles.reduce((total, file) => total + file.size, 0) > 5 * 1024 * 1024) {
        throw new Error("Gallery upload is too large");
      }
      const gallery_additions = await Promise.all(galleryFiles.map(async file => {
        const caption = file.name.replace(/\.[^.]+$/, "").slice(0, 160);
        return { src: await readAttachment(file, attachmentTypes), caption_ko: caption, caption_en: caption };
      }));
      await saveEntry({
        gallery_additions,
        ...Object.fromEntries(fields.map(key => [key, data.get(key)])),
        date: month ? year + "-" + month : year, id: record?.id, photo,
        revenue_inr: data.get("revenue_inr"), revenue_minimum: data.has("revenue_minimum"), ongoing: data.has("ongoing"),
        education: data.has("education"), birth_date: data.get("birth_date"),
      });
    } catch {
      setMessage("error");
    } finally {
      setPending(false);
    }
  }

  async function deleteEntry(id: string) {
    if (pending || !window.confirm(t.confirm)) return;
    setPending(true);
    setMessage(undefined);
    try {
      await saveEntry({ id, delete: true });
    } catch {
      setMessage("error");
    } finally {
      setPending(false);
    }
  }

  const entries = session?.entries ?? [];
  const rows = entries.toSorted((a, b) => {
    if (!a.date) return b.date ? 1 : 0;
    if (!b.date) return -1;
    return a.date.localeCompare(b.date);
  });
  const birthDate = entries.find(entry => entry.birth_date)?.birth_date;
  const preview = location ? mapPreview(location.address || location.link) : null;
  const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
  const formatter = new Intl.DateTimeFormat(language, { year: "numeric", month: "long", timeZone: "UTC" });
  const monthFormatter = new Intl.DateTimeFormat(language, { month: "long", timeZone: "UTC" });

  const editorForm = editing && (
    <form className="entry-editor" key={record?.id ?? "new"} onSubmit={submitEntry}>
      <h2 id={record ? "entry-editor-title" : undefined}>{record ? t.edit : t.add}</h2>
      <fieldset className="editor-section">
        <legend>{ko ? "������ �з�" : "Timeline date and category"}</legend>
        <div className="entry-fields">
          <label>{ko ? "����" : "Year"}
            <input name="year" inputMode="numeric" maxLength={4} pattern="(?!0000)[0-9]{4}" placeholder="2007" defaultValue={record?.date.slice(0, 4)} />
          </label>
          <label>{ko ? "��" : "Month"}
            <select name="month" defaultValue={record?.date.slice(5, 7) ?? ""}>
              <option value="">{ko ? "�� ������" : "No month selected"}</option>
              {Array.from({ length: 12 }, (_, index) => <option key={index} value={String(index + 1).padStart(2, "0")}>
                {monthFormatter.format(new Date(Date.UTC(2000, index, 1)))}
              </option>)}
            </select>
          </label>
          <label className="check-field"><input name="ongoing" type="checkbox" defaultChecked={record?.ongoing} />{ko ? "���� ��" : "In progress"}</label>
          <label className="check-field"><input name="education" type="checkbox" defaultChecked={record?.education} />{ko ? "�з¡��������ڰ�" : "Education and qualifications"}</label>
          <label>{ko ? "������ �������" : "Profile date of birth"}<input name="birth_date" type="date" defaultValue={record?.birth_date} /></label>
        </div>
      </fieldset>
      {editorGroups.map(group => <fieldset className="editor-section" key={group.en}>
        <legend>{ko ? group.ko : group.en}</legend>
        <div className="entry-fields">
        {group.fields.map(key => <label key={key}>{
        key === "clients_ko" ? (ko ? "������ (�ѱ�, �� �ٿ� �ϳ�)" : "Clients (Korean, one per line)") :
        key === "clients_en" ? (ko ? "������ (����, �� �ٿ� �ϳ�)" : "Clients (English, one per line)") :
        key === "website_links" ? (ko ? "�߰� ������Ʈ (�� �ٿ� �ϳ�)" : "More websites (one per line)") :
        key === "facts_ko" ? (ko ? "��� ǥ (�ѱ�: �׸� | ��)" : "Summary table (Korean: label | value)") :
        key === "facts_en" ? (ko ? "��� ǥ (����: �׸� | ��)" : "Summary table (English: label | value)") :
        key === "location_address" ? (ko ? "�˾��� ǥ���� ���� �ּ�" : "Address to show in map popup") : t[key]
      }{
        key.startsWith("body_") || key.startsWith("clients_") || key.startsWith("facts_") || key === "website_links" ?
          <textarea name={key} defaultValue={record?.[key]} maxLength={key === "website_links" ? 3000 : key.startsWith("facts_") ? 2500 : key.startsWith("clients_") ? 2000 : 4000} rows={3} /> :
          <input name={key} type={key === "url" ? "url" : "text"} defaultValue={record?.[key]} required={key.startsWith("title_")} maxLength={key === "url" ? 2000 : (key === "location" || key === "location_address") ? 500 : 120} />
        }</label>)}
        </div>
      </fieldset>)}
      <fieldset className="editor-section">
        <legend>{ko ? "����" : "Revenue"}</legend>
        <div className="entry-fields">
      <label>{ko ? "���� ���� �Ⱓ" : "Revenue period"}<input name="revenue_period" defaultValue={record?.revenue_period} maxLength={80} /></label>
      <label>{ko ? "����� (INR)" : "Revenue (INR)"}
        <input name="revenue_inr" inputMode="numeric" pattern="[0-9]{1,15}" defaultValue={record?.revenue_inr} />
      </label>
      <label className="check-field"><input name="revenue_minimum" type="checkbox" defaultChecked={record?.revenue_minimum} />{ko ? "���� �ݾ� (�̻�)" : "Minimum reported amount"}</label>
        </div>
      </fieldset>
      <fieldset className="editor-section">
        <legend>{ko ? "���� �� ÷��" : "Photos and attachments"}</legend>
      <label>{t.photo}<input type="file" name="image" accept={images.join(",")} /></label>
      <label>{ko ? "�߰� ÷�� (�̹�����PDF)" : "Additional attachments (images and PDFs)"}
        <input type="file" name="gallery" accept={attachmentTypes.join(",")} multiple />
        <small>{ko ? "�� ���� �հ� 5 MB���� �߰��� �� �ֽ��ϴ�." : "Add up to 5 MB total per upload."}</small>
      </label>
      {record?.photo && <label>{t.removePhoto}<input type="checkbox" name="remove" /></label>}
      </fieldset>
      {record && message === "error" && <p role="alert">{t.error}</p>}
      <div className="actions"><button className="primary" disabled={pending}>{t.save}</button><button type="button" onClick={() => setEditing(null)} disabled={pending}>{t.cancel}</button></div>
    </form>
  );

  return <>
    <header>
      <Link href="/">MS Journey</Link>
      <nav aria-label={language === "ko" ? "�� �޴�" : "Main navigation"}>
        <Link href={admin ? "/" : "/admin"}>{admin ? t.viewer : t.admin}</Link>
        <button type="button" onClick={toggleLanguage}>{language === "ko" ? "English" : "�ѱ���"}</button>
        {session && <button type="button" onClick={signOut} disabled={pending}>{t.logout}</button>}
      </nav>
    </header>
    <main>
      <section className="hero" aria-labelledby="name"><h1 id="name">{t.name}</h1><p className="intro" id="intro">{t.intro}</p>
        {canView && birthDate && <p className="profile-birth">{ko ? "�������" : "Date of birth"} <time dateTime={birthDate}>{birthDate}</time></p>}
      </section>
      {session !== undefined && !canView && <form id="login" onSubmit={signIn}>
        <h2>{admin ? t.adminLogin : t.viewerLogin}</h2>
        <label>{t.password}<input name="password" type="password" autoComplete="current-password" required maxLength={256} disabled={Boolean(!admin && lockedUntil)} /></label>
        <button className="primary" disabled={pending || Boolean(!admin && lockedUntil)}>{admin ? t.adminLogin : t.enter}</button>
        {!admin && lockedUntil > 0 && <p className="lock-message" role="status">
          {ko ? "������ �����ϴ�. �ٽ� �õ��� �� �ִ� �ð� �� " : "Viewing is locked. Try again after "}
          <time dateTime={new Date(lockedUntil).toISOString()}>{new Date(lockedUntil).toLocaleString(ko ? "ko-KR" : "en-IN")}</time>
        </p>}
      </form>}
      <p id="notice" role="status">{message === "unavailable" ? (language === "ko" ? "���� ��й�ȣ ������ Ȯ���� �ּ���." : "Check the server password configuration.") : message ? t[message] : ""}</p>
      {canEdit && <section>
        <form className="viewer-password" onSubmit={saveViewerPassword}>
          <h2>{ko ? "���� ��й�ȣ ����" : "Set viewer password"}</h2>
          <label>{ko ? "�� ���� ��й�ȣ" : "New viewer password"}
            <input name="viewerPassword" type="password" autoComplete="new-password" minLength={12} maxLength={256} required />
          </label>
          <label>{ko ? "�� ��й�ȣ Ȯ��" : "Confirm new password"}
            <input name="confirmPassword" type="password" autoComplete="new-password" minLength={12} maxLength={256} required />
          </label>
          <p>{ko ? "12�� �̻� �Է��ϼ���. �����ϸ� ���� ���� �α����� ����˴ϴ�." : "Use at least 12 characters. Saving signs out current viewers."}</p>
          <button className="primary" disabled={savingPassword}>{t.save}</button>
          {passwordMessage && <p role="status">{passwordMessage === "saved" ?
            (ko ? "���� ��й�ȣ�� �����߽��ϴ�." : "Viewer password saved.") : passwordMessage === "invalid" ?
              (ko ? "��й�ȣ�� ���� ��ġ�ϰ� ������ ��й�ȣ�� �ٸ��� Ȯ���ϼ���." : "Enter matching passwords that differ from the administrator password.") : t.error}</p>}
        </form>
        <button type="button" className="primary" onClick={() => setEditing("new")} disabled={pending}>{t.add}</button>
        {editing === "new" && editorForm}
      </section>}
      {canView && <section className="timeline" aria-labelledby="intro">
        {!rows.length && <p>{t.empty}</p>}
        {rows.map((entry, index) => {
          const month = entry.date.slice(0, 7);
          const year = month.slice(0, 4);
          const title = entry[ko ? "title_ko" : "title_en"];
          const previous = rows[index - 1];
          const clients = entry[ko ? "clients_ko" : "clients_en"]?.split(/\r?\n/).map(name => name.trim()).filter(Boolean);
          const body = entry[ko ? "body_ko" : "body_en"];
          const facts = (entry[ko ? "facts_ko" : "facts_en"] ?? "").split(/\r?\n/).flatMap(line => {
            const divider = line.indexOf("|");
            if (divider < 1) return [];
            return [{ label: line.slice(0, divider).trim(), value: line.slice(divider + 1).trim() }];
          });
          if (entry.revenue_inr !== undefined) {
            const label = ko ? "����" : "Revenue";
            facts.push({
              label: entry.revenue_period ? label + " �� " + entry.revenue_period : label,
              value: (entry.revenue_minimum && !ko ? "At least " : "") +
                "INR " + inr.format(entry.revenue_inr) + (entry.revenue_minimum && ko ? " �̻�" : ""),
            });
          }
          const photos = [
            ...(entry.photo ? [{ src: entry.photo, caption: ko ? "��ǥ ����" : "Featured photo" }] : []),
            ...(entry.gallery ?? []).map(photo => ({ src: photo.src, caption: ko ? photo.caption_ko : photo.caption_en })),
          ];
          const galleryImages = photos.filter(photo => !photo.src.startsWith("data:application/pdf;base64,"));
          const hasLocation = Boolean(entry.location || entry.location_address);
          const websites = [...new Set([entry.url, ...(entry.website_links?.split(/\r?\n/) ?? [])]
            .map(link => link.trim()).filter(Boolean))];
          return <div key={entry.id}>
            {(!previous || year !== previous.date.slice(0, 4)) &&
              <h2 className="year">{year || (ko ? "�Ⱓ �̱���" : "Dates not recorded")}</h2>}
            <article className={["arrival-india-first", "arrival-chennai", "relocation-bengaluru", "india-life-act-four"].includes(entry.id) ? "journey-chapter" : undefined}>
              {month && <time dateTime={month}>{month.length === 4 ? year : formatter.format(new Date(month + "-01T00:00:00Z"))}</time>}
              {entry.ongoing && <p className="timeline-status">{ko ? "���� ��" : "In progress"}</p>}
              <h3>{title}</h3>
              <p>{body}</p>
              {facts.length > 0 && <table className="entry-facts" aria-label={ko ? "�̷� ���" : "Entry summary"}>
                <tbody>{facts.map(({ label, value }, index) =>
                  <tr key={index} className={/����|revenue/i.test(label) && !/^(�̱���|not reported)$/i.test(value) ? "revenue-row" : undefined}>
                    <th scope="row">{label}</th><td>{value}</td>
                  </tr>
                )}</tbody>
              </table>}
              {clients && clients.length > 0 && <section className="clients">
                <h4>{ko ? "�ֿ� ������ ������" : "Selected consulting clients"}</h4>
                <ul>{clients.map((client, index) => {
                  const logo = entry.client_logos?.find(asset => asset[ko ? "name_ko" : "name_en"] === client);
                  return <li key={index}>
                    {logo && <img src={logo.src} alt="" loading="lazy" />}
                    <span>{client}</span>
                  </li>;
                })}</ul>
              </section>}
              {(photos.length > 0 || hasLocation) && <div className="media-thumbnails">
                {photos.map((photo, index) => photo.src.startsWith("data:application/pdf;base64,") ?
                  <button className="media-thumb document-thumb" key={index} type="button"
                    onClick={() => openPdf(photo)}
                    aria-label={photo.caption ? (ko ? "PDF �̸�����: " : "Preview PDF: ") + photo.caption : (ko ? "PDF �̸�����" : "Preview PDF")}>
                    <span className="document-thumb-art" aria-hidden="true">PDF</span>
                    <span>{photo.caption || (ko ? "PDF �̸�����" : "Preview PDF")}</span>
                  </button> : <button className="media-thumb" key={index} type="button"
                  aria-label={(ko ? "���� ũ�� ����: " : "Enlarge photo: ") + photo.caption}
                  onClick={() => {
                    setPhotoViewer({ photos: galleryImages, index: galleryImages.indexOf(photo) });
                    photoDialog.current?.showModal();
                  }}>
                  <img src={photo.src} alt="" loading="lazy" referrerPolicy="no-referrer" />
                  <span>{photo.caption}</span>
                </button>)}
                {hasLocation && <button className="media-thumb map-thumb" type="button" onClick={() => {
                  setLocation({ link: entry.location || entry.location_address || "", address: entry.location_address });
                  mapDialog.current?.showModal();
                }}>
                  <span className="map-thumb-art" aria-hidden="true"><i /></span>
                  <span>{ko ? "��ġ ����" : "View location"}</span>
                </button>}
              </div>}
              {(websites.length > 0 || canEdit) && <div className="actions">
                {websites.map(link => <a className="website-button" key={link} href={link} target="_blank" rel="noopener noreferrer">
                  {websites.length === 1 ? (ko ? "������Ʈ �湮" : "Visit website") : new URL(link).hostname}
                </a>)}
                {canEdit && <>
                  <button type="button" onClick={() => { setMessage(undefined); setEditing(entry); }} disabled={pending}>{t.edit}</button>
                  <button type="button" onClick={() => void deleteEntry(entry.id)} disabled={pending}>{t.remove}</button>
                </>}
              </div>}
            </article>
          </div>;
        })}
      </section>}
      <dialog className="map-dialog edit-dialog" ref={editorDialog} aria-labelledby="entry-editor-title"
        onCancel={event => {
          event.preventDefault();
          if (!pending) setEditing(null);
        }}>
        {canEdit && record && editorForm}
      </dialog>
      <dialog className="map-dialog photo-dialog" ref={photoDialog} aria-labelledby="photo-title"
        onClose={() => setPhotoViewer(null)}
        onKeyDown={event => {
          if (!canBrowsePhotos || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
          event.preventDefault();
          movePhoto(event.key === "ArrowLeft" ? -1 : 1);
        }}
        onClick={event => { if (event.target === event.currentTarget) photoDialog.current?.close(); }}>
        <div className="map-dialog-panel">
          <div className="map-dialog-header">
            <h2 id="photo-title" aria-live="polite">{activePhoto?.caption || (ko ? "����" : "Photo")}</h2>
            <button type="button" onClick={() => photoDialog.current?.close()}>{ko ? "�ݱ�" : "Close"}</button>
          </div>
          {activePhoto && <div className={canBrowsePhotos ? "photo-navigation" : undefined}>
            {canBrowsePhotos && <button type="button" aria-label={ko ? "���� ����" : "Previous photo"} onClick={() => movePhoto(-1)}>?</button>}
            <img src={activePhoto.src} alt={activePhoto.caption} referrerPolicy="no-referrer" />
            {canBrowsePhotos && <button type="button" aria-label={ko ? "���� ����" : "Next photo"} onClick={() => movePhoto(1)}>?</button>}
          </div>}
        </div>
      </dialog>
      <dialog className="map-dialog pdf-dialog" ref={pdfDialog} aria-labelledby="pdf-title"
        onClose={() => setPdf(null)}
        onClick={event => { if (event.target === event.currentTarget) pdfDialog.current?.close(); }}>
        <div className="map-dialog-panel">
          <div className="map-dialog-header">
            <h2 id="pdf-title">{pdf?.caption || (ko ? "PDF �̸�����" : "Preview PDF")}</h2>
            <button type="button" onClick={() => pdfDialog.current?.close()}>{ko ? "�ݱ�" : "Close"}</button>
          </div>
          {pdf && <>
            <iframe src={pdf.url} title={pdf.caption} />
            <div className="actions">
              <a className="website-button" href={pdf.url} target="_blank" rel="noopener noreferrer">{ko ? "�� �ǿ��� ����" : "Open in new tab"}</a>{" "}
              <a className="website-button" href={pdf.url} download={pdf.caption + ".pdf"}>{ko ? "�ٿ�ε�" : "Download"}</a>
            </div>
          </>}
        </div>
      </dialog>
      <dialog className="map-dialog" ref={mapDialog} aria-labelledby="map-title" onClose={() => setLocation(null)}
        onClick={event => { if (event.target === event.currentTarget) mapDialog.current?.close(); }}>
        <div className="map-dialog-panel">
          <div className="map-dialog-header">
            <h2 id="map-title">{ko ? "��ġ ����" : "View location"}</h2>
            <button type="button" onClick={() => mapDialog.current?.close()}>{ko ? "�ݱ�" : "Close"}</button>
          </div>
          {location && <>
            <p>{location.address || location.link}</p>
            {preview && <iframe src={preview} title={ko ? "��ġ ����" : "Location map"} referrerPolicy="no-referrer" />}
            <a className="map-link" href={mapUrl(location.link)}>{ko ? "���۸����� ����" : "Open in Google Maps"}</a>
          </>}
        </div>
      </dialog>
    </main>
  </>;
}
