"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { labels } from "@/lib/labels";
import { maxGalleryPhotos, standardUploadBytes, videoUploadBytes, type Entry, type Role } from "@/lib/types";

type Language = keyof typeof labels;
type Label = keyof typeof labels.ko;
type Session = { role: Role; entries: Entry[] };
type Photo = { src: string; caption: string };
const fields = ["title_ko", "title_en", "body_ko", "body_en", "url", "website_links", "location", "location_address", "clients_ko", "clients_en", "facts_ko", "facts_en", "revenue_period"] as const;
const editorGroups = [
  { ko: "제목과 설명", en: "Title and description", fields: ["title_ko", "title_en", "body_ko", "body_en"] },
  { ko: "웹사이트와 위치", en: "Websites and location", fields: ["url", "website_links", "location", "location_address"] },
  { ko: "고객사와 요약 표", en: "Clients and summary tables", fields: ["clients_ko", "clients_en", "facts_ko", "facts_en"] },
] as const;
const images = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const attachmentTypes = [...images, "application/pdf", "video/mp4", "video/webm"];
const isVideoFile = (file: File) => file.type === "video/mp4" || file.type === "video/webm";
const fitsUpload = (files: File[]) => {
  const standardBytes = files.reduce((total, file) => total + (isVideoFile(file) ? 0 : file.size), 0);
  return standardBytes <= standardUploadBytes && files.reduce((total, file) => total + file.size, 0) <= videoUploadBytes;
};
const isVideo = (src: string) => src.startsWith("data:video/");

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
    if (!query && /^\/maps\/(?:place|search)\//.test(url.pathname)) {
      try {
        query = decodeURIComponent(url.pathname.split("/")[3] ?? "").replace(/\+/g, " ");
      } catch {
        query = null;
      }
    }
    if (!query) query = url.pathname.match(/@(-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?)/)?.[1] ?? null;
  }
  return query ? "https://www.google.com/maps?output=embed&q=" + encodeURIComponent(query) : null;
}

function readAttachment(file: File, allowedTypes: string[] = images) {
  if (file.size > (isVideoFile(file) ? videoUploadBytes : standardUploadBytes) || !allowedTypes.includes(file.type)) throw new Error("Invalid attachment");
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export default function Portfolio({ admin, initialLanguage }: { admin: boolean; initialLanguage: Language }) {
  const [language, setLanguage] = useState<Language>(initialLanguage);
  const [session, setSession] = useState<Session | null>();
  const [message, setMessage] = useState<Label | "unavailable" | "viewerDisabled">();
  const [editing, setEditing] = useState<Entry | "new" | null>(null);
  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);
  const [attachmentError, setAttachmentError] = useState("");
  const [pending, setPending] = useState(false);
  const [location, setLocation] = useState<{ link: string; address?: string } | null>(null);
  const passwordDialog = useRef<HTMLDialogElement>(null);
  const editorDialog = useRef<HTMLDialogElement>(null);
  const mapDialog = useRef<HTMLDialogElement>(null);
  const photoDialog = useRef<HTMLDialogElement>(null);
  const pdfDialog = useRef<HTMLDialogElement>(null);
  const videoDialog = useRef<HTMLDialogElement>(null);
  const [video, setVideo] = useState<Photo | null>(null);
  const [pdf, setPdf] = useState<{ url: string; caption: string } | null>(null);
  const [photoViewer, setPhotoViewer] = useState<{ photos: Photo[]; index: number } | null>(null);
  const activePhoto = photoViewer?.photos[photoViewer.index];
  const canBrowsePhotos = (photoViewer?.photos.length ?? 0) > 1;
  const [lockedUntil, setLockedUntil] = useState(0);
  const [showPassword, setShowPassword] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState<"saved" | "invalid" | "error">();
  const [savingPassword, setSavingPassword] = useState(false);
  const ko = language === "ko";
  const t = labels[language];
  const canEdit = admin && session?.role === "root";
  const canView = Boolean(session && (!admin || canEdit));
  const record = editing && editing !== "new" ? editing : null;

  function openEditor(entry: Entry | "new") {
    setMessage(undefined);
    setAttachmentError("");
    setQueuedFiles([]);
    setEditing(entry);
  }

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
    const saved = localStorage.getItem("ms-language");
    if (saved === "ko" || saved === "en") {
      setLanguage(saved);
      document.documentElement.lang = saved;
    }
    let active = true;
    request<Session>(admin ? "timeline" : "timeline?viewer=1").then(value => {
      if (active) setSession(value);
    }).catch(error => {
      if (!active) return;
      setSession(null);
      if (error instanceof ApiError && error.retryAfter) {
        setLockedUntil(Date.now() + error.retryAfter * 1000);
      } else if (!(error instanceof ApiError && error.status === 401)) {
        setMessage(error instanceof ApiError && error.status === 503 ? "unavailable" : "error");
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
    document.cookie = "ms-language=" + next + "; Path=/; Max-Age=31536000; SameSite=Lax";
    document.documentElement.lang = next;
  }

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || (lockedUntil)) return;
    const form = event.currentTarget;
    const password = new FormData(form).get("password");
    setShowPassword(false);
    setPending(true);
    setMessage(undefined);
    try {
      await request("login", { role: admin ? "root" : "viewer", password });
      form.reset();
      setSession(await request<Session>("timeline"));
    } catch (error) {
      form.reset();
      const status = error instanceof ApiError ? error.status : 0;
      if (error instanceof ApiError && error.retryAfter) {
        setLockedUntil(Date.now() + error.retryAfter * 1000);
      } else {
        setMessage(status === 429 ? "limit" : status === 401 ? "invalid" : status === 503 ? "unavailable" : !admin && status === 403 ? "viewerDisabled" : "error");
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
      videoDialog.current?.close();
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
    const change = await request<{ entry: Entry } | { deletedId: string }>("entries", payload);
    setSession(current => {
      if (!current) return current;
      if ("deletedId" in change) {
        return { ...current, entries: current.entries.filter(entry => entry.id !== change.deletedId) };
      }
      const saved = change.entry;
      const entries = current.entries.some(entry => entry.id === saved.id)
        ? current.entries.map(entry => entry.id === saved.id ? saved : entry)
        : [saved, ...current.entries];
      return { ...current, entries };
    });
    setEditing(null);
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
        yearInput.setCustomValidity(ko ? "월을 지정한 경우 연도도 입력해 주세요." : "Enter a year when you select a month.");
        yearInput.reportValidity();
        yearInput.setCustomValidity("");
      }
      return;
    }
    setPending(true);
    setMessage(undefined);
    try {
      const image = data.get("image");
      const photo = image instanceof File && image.size ? await readAttachment(image) : data.has("remove") ? "" : undefined;
      const galleryFiles = queuedFiles;
      if (galleryFiles.length > maxGalleryPhotos || !fitsUpload(image instanceof File ? [...galleryFiles, image] : galleryFiles)) {
        throw new Error("Gallery upload is too large");
      }
      const gallery_additions = await Promise.all(galleryFiles.map(async file => {
        const caption = file.name.replace(/\.[^.]+$/, "").slice(0, 160);
        return { src: await readAttachment(file, attachmentTypes), caption_ko: caption, caption_en: caption };
      }));
      const gallery_removals = await Promise.all(data.getAll("gallery_remove").map(async value => {
        const attachment = record?.gallery?.[Number(value)];
        if (!attachment) throw new Error("Invalid attachment selection");
        const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(attachment.src));
        return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
      }));
      await saveEntry({
        gallery_additions, gallery_removals,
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
        <legend>{ko ? "시점과 분류" : "Timeline date and category"}</legend>
        <div className="entry-fields">
          <label>{ko ? "연도" : "Year"}
            <input name="year" inputMode="numeric" maxLength={4} pattern="(?!0000)[0-9]{4}" placeholder="2007" defaultValue={record?.date.slice(0, 4)} />
          </label>
          <label>{ko ? "월" : "Month"}
            <select name="month" defaultValue={record?.date.slice(5, 7) ?? ""}>
              <option value="">{ko ? "월 미지정" : "No month selected"}</option>
              {Array.from({ length: 12 }, (_, index) => <option key={index} value={String(index + 1).padStart(2, "0")}>
                {monthFormatter.format(new Date(Date.UTC(2000, index, 1)))}
              </option>)}
            </select>
          </label>
          <label className="check-field"><input name="ongoing" type="checkbox" defaultChecked={record?.ongoing} />{ko ? "진행 중" : "In progress"}</label>
          <label className="check-field"><input name="education" type="checkbox" defaultChecked={record?.education} />{ko ? "학력·교육·자격" : "Education and qualifications"}</label>
          <label>{ko ? "프로필 생년월일" : "Profile date of birth"}<input name="birth_date" type="date" defaultValue={record?.birth_date} /></label>
        </div>
      </fieldset>
      {editorGroups.map(group => <fieldset className="editor-section" key={group.en}>
        <legend>{ko ? group.ko : group.en}</legend>
        <div className="entry-fields">
        {group.fields.map(key => <label key={key}>{
        key === "clients_ko" ? (ko ? "고객사 (한글, 한 줄에 하나)" : "Clients (Korean, one per line)") :
        key === "clients_en" ? (ko ? "고객사 (영문, 한 줄에 하나)" : "Clients (English, one per line)") :
        key === "website_links" ? (ko ? "추가 웹사이트 (한 줄에 하나)" : "More websites (one per line)") :
        key === "facts_ko" ? (ko ? "요약 표 (한글: 항목 | 값)" : "Summary table (Korean: label | value)") :
        key === "facts_en" ? (ko ? "요약 표 (영어: 항목 | 값)" : "Summary table (English: label | value)") :
        key === "location_address" ? (ko ? "팝업에 표시할 지도 주소" : "Address to show in map popup") : t[key]
      }{
        key.startsWith("body_") || key.startsWith("clients_") || key.startsWith("facts_") || key === "website_links" ?
          <textarea name={key} defaultValue={record?.[key]} maxLength={key === "website_links" ? 3000 : key.startsWith("facts_") ? 2500 : key.startsWith("clients_") ? 2000 : 4000} rows={3} /> :
          <input name={key} type={key === "url" ? "url" : "text"} defaultValue={record?.[key]} required={key.startsWith("title_")} maxLength={key === "url" ? 2000 : (key === "location" || key === "location_address") ? 500 : 120} />
        }</label>)}
        </div>
      </fieldset>)}
      <fieldset className="editor-section">
        <legend>{ko ? "매출" : "Revenue"}</legend>
        <div className="entry-fields">
      <label>{ko ? "매출 기준 기간" : "Revenue period"}<input name="revenue_period" defaultValue={record?.revenue_period} maxLength={80} /></label>
      <label>{ko ? "매출액 (INR)" : "Revenue (INR)"}
        <input name="revenue_inr" inputMode="numeric" pattern="[0-9]{1,15}" defaultValue={record?.revenue_inr} />
      </label>
      <label className="check-field"><input name="revenue_minimum" type="checkbox" defaultChecked={record?.revenue_minimum} />{ko ? "하한 금액 (이상)" : "Minimum reported amount"}</label>
        </div>
      </fieldset>
      <fieldset className="editor-section">
        <legend>{ko ? "사진 및 첨부" : "Photos and attachments"}</legend>
        {(record?.photo || Boolean(record?.gallery?.length)) && <div className="editor-attachments">
          <p>{ko ? "삭제할 사진이나 첨부 파일을 선택하세요." : "Select photos or attachments to remove."}</p>
          <div className="editor-attachment-grid">
            {record?.photo && <label className="editor-attachment">
              <img src={record.photo} alt="" />
              <span><input type="checkbox" name="remove" disabled={pending} />{ko ? "대표 사진" : "Cover photo"}</span>
            </label>}
            {record?.gallery?.map((attachment, index) => <label className="editor-attachment" key={index}>
              {attachment.src.startsWith("data:application/pdf;") ? <strong>PDF</strong> : isVideo(attachment.src) ? <strong>{ko ? "동영상" : "Video"}</strong> : <img src={attachment.src} alt="" loading="lazy" />}
              <span><input type="checkbox" name="gallery_remove" value={index} disabled={pending} />{(ko ? attachment.caption_ko : attachment.caption_en) || (ko ? "첨부 파일" : "Attachment")}</span>
            </label>)}
          </div>
        </div>}
        <label>{t.photo}<input type="file" name="image" accept={images.join(",")} disabled={pending} /></label>
        <label>{ko ? "추가 첨부 (이미지·PDF·동영상)" : "Additional attachments (images, PDFs and videos)"}
          <input type="file" accept={attachmentTypes.join(",")} multiple disabled={pending} onChange={event => {
            const selected = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            const combined = [...queuedFiles];
            for (const file of selected) {
              if (!combined.some(previous => previous.name === file.name && previous.size === file.size && previous.lastModified === file.lastModified)) combined.push(file);
            }
            if (combined.length > maxGalleryPhotos || !fitsUpload(combined)) {
              setAttachmentError(ko ? "동영상 포함 총 10 MB, 사진·PDF 합계 5 MB까지 저장할 수 있습니다." : "Up to 10 MB total with videos, including up to 5 MB of photos and PDFs.");
              return;
            }
            setAttachmentError("");
            setQueuedFiles(combined);
          }} />
          <small>{ko ? "동영상은 최대 10 MB입니다. 한 번에 동영상 포함 총 10 MB, 사진·PDF 합계 5 MB까지 올릴 수 있습니다." : "Videos can be up to 10 MB. Each save allows 10 MB total, including up to 5 MB of photos and PDFs."}</small>
        </label>
        {attachmentError && <p role="alert">{attachmentError}</p>}
        {queuedFiles.length > 0 && <ul className="editor-upload-queue">
          {queuedFiles.map((file, index) => <li key={index}>
            <span>{file.name}</span>
            <button type="button" disabled={pending} onClick={() => {
              setQueuedFiles(files => files.filter((_, position) => position !== index));
              setAttachmentError("");
            }} aria-label={(ko ? "첨부 선택 취소 " : "Remove pending file ") + file.name}>{ko ? "제외" : "Remove"}</button>
          </li>)}
        </ul>}
      </fieldset>
      {message === "error" && <p role="alert">{t.error}</p>}
      <div className="actions"><button className="primary" disabled={pending}>{t.save}</button><button type="button" onClick={() => setEditing(null)} disabled={pending}>{t.cancel}</button></div>
    </form>
  );

  return <>
    <header>
      <Link href="/">Minsub Journey</Link>
      <nav aria-label={language === "ko" ? "주 메뉴" : "Main navigation"}>
        <Link href={admin ? "/" : "/admin"}>{admin ? t.viewer : t.admin}</Link>
        {canEdit && <button type="button" aria-haspopup="dialog" onClick={() => passwordDialog.current?.showModal()}>
          {ko ? "열람 비밀번호 변경" : "Change viewer password"}
        </button>}
        <button
          type="button"
          className="language-toggle"
          onClick={toggleLanguage}
          aria-label={language === "ko" ? "영어로 전환" : "Switch to Korean"}
          title={language === "ko" ? "영어로 전환" : "Switch to Korean"}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <ellipse cx="12" cy="12" rx="4" ry="9" />
            <path d="M3 12h18" />
          </svg>
        </button>
        {session && <button type="button" onClick={signOut} disabled={pending}>{t.logout}</button>}
      </nav>
    </header>
    <main className={canView ? undefined : "sign-in-page"}>
      <section className="hero" aria-labelledby="name"><h1 id="name">{t.name}</h1><p className="intro" id="intro">{t.intro}</p>
        {canView && birthDate && <p className="profile-birth">{ko ? "생년월일" : "Date of birth"} <time dateTime={birthDate}>{birthDate}</time></p>}
      </section>
      {session !== undefined && !canView && <form id="login" onSubmit={signIn}>
        <h2>{admin ? t.adminLogin : t.viewerLogin}</h2>
        <div className="password-field">
          <label htmlFor="sign-in-password">{t.password}</label>
          <div className="password-input">
            <input id="sign-in-password" name="password" type={showPassword ? "text" : "password"}
              autoComplete="current-password" required maxLength={256} disabled={pending || Boolean(lockedUntil)} />
            <button type="button" className="password-toggle" aria-controls="sign-in-password"
              aria-label={showPassword ? (ko ? "비밀번호 숨기기" : "Hide password") : (ko ? "비밀번호 보기" : "Show password")}
              disabled={pending || Boolean(lockedUntil)} onClick={() => setShowPassword(visible => !visible)}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z" />
                <circle cx="12" cy="12" r="2.5" />
                {showPassword && <path d="m3 3 18 18" />}
              </svg>
            </button>
          </div>
        </div>
        <button className="primary" disabled={pending || Boolean(lockedUntil)}>{admin ? t.adminLogin : t.enter}</button>
        {lockedUntil > 0 && <p className="lock-message" role="status">
          {ko ? "로그인이 잠겼습니다. 다시 시도할 수 있는 시간 " : "Sign-in is locked. Try again after "}
          <time dateTime={new Date(lockedUntil).toISOString()}>{new Date(lockedUntil).toLocaleString(ko ? "ko-KR" : "en-IN")}</time>
        </p>}
      </form>}
      <p id="notice" role="status">{message === "unavailable" ? (language === "ko" ? "서버 비밀번호 설정을 확인해 주세요." : "Check the server password configuration.") : message === "viewerDisabled" ? (ko ? "관리자가 새 열람 비밀번호를 등록할 때까지 열람할 수 없습니다." : "Viewing is closed until an administrator registers a new password.") : message ? t[message] : ""}</p>
      {canEdit && <section>
        <button type="button" className="primary" onClick={() => openEditor("new")} disabled={pending}>{t.add}</button>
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
            const label = ko ? "매출" : "Revenue";
            facts.push({
              label: entry.revenue_period ? label + " · " + entry.revenue_period : label,
              value: (entry.revenue_minimum && !ko ? "At least " : "") +
                "INR " + inr.format(entry.revenue_inr) + (entry.revenue_minimum && ko ? " 이상" : ""),
            });
          }
          const photos = [
            ...(entry.photo ? [{ src: entry.photo, caption: ko ? "대표 사진" : "Featured photo" }] : []),
            ...(entry.gallery ?? []).map(photo => ({ src: photo.src, caption: ko ? photo.caption_ko : photo.caption_en })),
          ];
          const galleryImages = photos.filter(photo => !isVideo(photo.src) && !photo.src.startsWith("data:application/pdf;base64,"));
          const hasLocation = Boolean(entry.location || entry.location_address);
          const websites = [...new Set([entry.url, ...(entry.website_links?.split(/\r?\n/) ?? [])]
            .map(link => link.trim()).filter(Boolean))];
          return <div key={entry.id}>
            {(!previous || year !== previous.date.slice(0, 4)) &&
              <h2 className="year">{year || (ko ? "기간 미기재" : "Dates not recorded")}</h2>}
            <article className={["arrival-india-first", "arrival-chennai", "relocation-bengaluru", "india-life-act-four"].includes(entry.id) ? "journey-chapter" : undefined}>
              {month && <time dateTime={month}>{month.length === 4 ? year : formatter.format(new Date(month + "-01T00:00:00Z"))}</time>}
              {entry.ongoing && <p className="timeline-status">{ko ? "진행 중" : "In progress"}</p>}
              <h3>{title}</h3>
              <p>{body}</p>
              {facts.length > 0 && <table className="entry-facts" aria-label={ko ? "이력 요약" : "Entry summary"}>
                <tbody>{facts.map(({ label, value }, index) =>
                  <tr key={index} className={/매출|revenue/i.test(label) && !/^(미기재|not reported)$/i.test(value) ? "revenue-row" : undefined}>
                    <th scope="row">{label}</th><td>{value}</td>
                  </tr>
                )}</tbody>
              </table>}
              {clients && clients.length > 0 && <section className="clients">
                <h4>{ko ? "주요 컨설팅 고객사" : "Selected consulting clients"}</h4>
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
                    aria-label={photo.caption ? (ko ? "PDF 미리보기: " : "Preview PDF: ") + photo.caption : (ko ? "PDF 미리보기" : "Preview PDF")}>
                    <span className="document-thumb-art" aria-hidden="true">PDF</span>
                    <span>{photo.caption || (ko ? "PDF 미리보기" : "Preview PDF")}</span>
                  </button> : isVideo(photo.src) ? <button className="media-thumb document-thumb" key={index} type="button"
                    onClick={() => {
                      setVideo(photo);
                      videoDialog.current?.showModal();
                    }}>
                    <span className="document-thumb-art" aria-hidden="true">▶</span>
                    <span>{photo.caption || (ko ? "동영상 재생" : "Play video")}</span>
                  </button> : <button className="media-thumb" key={index} type="button"
                  aria-label={(ko ? "사진 크게 보기: " : "Enlarge photo: ") + photo.caption}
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
                  <span>{ko ? "위치 보기" : "View location"}</span>
                </button>}
              </div>}
              {(websites.length > 0 || canEdit) && <div className="actions">
                {websites.map(link => <a className="website-button" key={link} href={link} target="_blank" rel="noopener noreferrer">
                  {websites.length === 1 ? (ko ? "웹사이트 방문" : "Visit website") : new URL(link).hostname}
                </a>)}
                {canEdit && <>
                  <button type="button" onClick={() => openEditor(entry)} disabled={pending}>{t.edit}</button>
                  <button type="button" onClick={() => void deleteEntry(entry.id)} disabled={pending}>{t.remove}</button>
                </>}
              </div>}
            </article>
          </div>;
        })}
      </section>}
      {canEdit && <dialog className="map-dialog viewer-password-dialog" ref={passwordDialog}
        aria-labelledby="viewer-password-title"
        onCancel={event => { if (savingPassword) event.preventDefault(); }}
        onClose={event => {
          event.currentTarget.querySelector("form")?.reset();
          setPasswordMessage(undefined);
        }}
      >
        <form className="viewer-password" onSubmit={saveViewerPassword}>
          <h2 id="viewer-password-title">{ko ? "열람 비밀번호 설정" : "Change viewer password"}</h2>
          <label>{ko ? "새 열람 비밀번호" : "New viewer password"}
            <input name="viewerPassword" type="password" autoComplete="new-password" minLength={12} maxLength={256} required />
          </label>
          <label>{ko ? "새 비밀번호 확인" : "Confirm new password"}
            <input name="confirmPassword" type="password" autoComplete="new-password" minLength={12} maxLength={256} required />
          </label>
          <p>{ko ? "12자 이상 입력하세요. 저장하면 기존 열람 세션이 종료되며, 30일 후 비밀번호가 만료됩니다. 관리자가 새 열람 비밀번호를 등록할 때까지 열람할 수 없습니다." : "Use at least 12 characters. Saving signs out current viewers. The password expires after 30 days. Viewing stays closed until an administrator registers a new password."}</p>
          <div className="actions">
            <button className="primary" disabled={savingPassword}>{t.save}</button>
            <button type="button" disabled={savingPassword} onClick={() => passwordDialog.current?.close()}>
              {passwordMessage === "saved" ? (ko ? "닫기" : "Close") : t.cancel}
            </button>
          </div>
          {passwordMessage && <p role="status">{passwordMessage === "saved" ?
            (ko ? "열람 비밀번호를 저장했습니다." : "Viewer password saved.") : passwordMessage === "invalid" ?
              (ko ? "비밀번호가 서로 일치하고 관리자 비밀번호와 다른지 확인하세요." : "Enter matching passwords that differ from the administrator password.") : t.error}</p>}
        </form>
      </dialog>}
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
            <h2 id="photo-title" aria-live="polite">{activePhoto?.caption || (ko ? "사진" : "Photo")}</h2>
            <button type="button" onClick={() => photoDialog.current?.close()}>{ko ? "닫기" : "Close"}</button>
          </div>
          {activePhoto && <div className={canBrowsePhotos ? "photo-navigation" : undefined}>
            {canBrowsePhotos && <button type="button" aria-label={ko ? "이전 사진" : "Previous photo"} onClick={() => movePhoto(-1)}>‹</button>}
            <img src={activePhoto.src} alt={activePhoto.caption} referrerPolicy="no-referrer" />
            {canBrowsePhotos && <button type="button" aria-label={ko ? "다음 사진" : "Next photo"} onClick={() => movePhoto(1)}>›</button>}
          </div>}
        </div>
      </dialog>
      <dialog className="map-dialog pdf-dialog" ref={pdfDialog} aria-labelledby="pdf-title"
        onClose={() => setPdf(null)}
        onClick={event => { if (event.target === event.currentTarget) pdfDialog.current?.close(); }}>
        <div className="map-dialog-panel">
          <div className="map-dialog-header">
            <h2 id="pdf-title">{pdf?.caption || (ko ? "PDF 미리보기" : "Preview PDF")}</h2>
            <button type="button" onClick={() => pdfDialog.current?.close()}>{ko ? "닫기" : "Close"}</button>
          </div>
          {pdf && <>
            <iframe src={pdf.url} title={pdf.caption} />
            <div className="actions">
              <a className="website-button" href={pdf.url} target="_blank" rel="noopener noreferrer">{ko ? "새 탭에서 열기" : "Open in new tab"}</a>{" "}
              <a className="website-button" href={pdf.url} download={pdf.caption + ".pdf"}>{ko ? "다운로드" : "Download"}</a>
            </div>
          </>}
        </div>
      </dialog>
      <dialog className="map-dialog video-dialog" ref={videoDialog} aria-labelledby="video-title"
        onClose={() => setVideo(null)}
        onClick={event => { if (event.target === event.currentTarget) videoDialog.current?.close(); }}>
        <div className="map-dialog-panel">
          <div className="map-dialog-header">
            <h2 id="video-title">{video?.caption || (ko ? "동영상" : "Video")}</h2>
            <button type="button" onClick={() => videoDialog.current?.close()}>{ko ? "닫기" : "Close"}</button>
          </div>
          {video && <video src={video.src} controls playsInline preload="metadata" />}
        </div>
      </dialog>
      <dialog className="map-dialog" ref={mapDialog} aria-labelledby="map-title" onClose={() => setLocation(null)}
        onClick={event => { if (event.target === event.currentTarget) mapDialog.current?.close(); }}>
        <div className="map-dialog-panel">
          <div className="map-dialog-header">
            <h2 id="map-title">{ko ? "위치 보기" : "View location"}</h2>
            <button type="button" onClick={() => mapDialog.current?.close()}>{ko ? "닫기" : "Close"}</button>
          </div>
          {location && <>
            <p>{location.address || location.link}</p>
            {preview && <iframe src={preview} title={ko ? "위치 지도" : "Location map"} referrerPolicy="no-referrer" />}
            <a className="map-link" href={mapUrl(location.link)}>{ko ? "구글맵으로 보기" : "Open in Google Maps"}</a>
          </>}
        </div>
      </dialog>
    </main>
  </>;
}
