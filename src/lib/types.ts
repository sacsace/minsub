export const standardUploadBytes = 5 * 1024 * 1024;
export const videoUploadBytes = 10 * 1024 * 1024;
export const maxGalleryPhotos = 40;

export type Role = "root" | "viewer";

export type ClientLogo = { name_ko: string; name_en: string; src: string };

export type EntryPhoto = { src: string; caption_ko: string; caption_en: string };

export type Entry = {
  id: string;
  date: string;
  title_ko: string;
  title_en: string;
  body_ko: string;
  body_en: string;
  photo: string;
  gallery?: EntryPhoto[];
  facts_ko?: string;
  facts_en?: string;
  location: string;
  location_address?: string;
  url: string;
  website_links?: string;
  clients_ko?: string;
  clients_en?: string;
  client_logos?: ClientLogo[];
  revenue_inr?: number;
  revenue_period?: string;
  revenue_minimum?: boolean;
  ongoing?: boolean;
  education?: boolean;
  birth_date?: string;
};
