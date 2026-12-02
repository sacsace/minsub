import { cookies, headers } from "next/headers";

export async function requestLanguage(): Promise<"ko" | "en"> {
  const saved = (await cookies()).get("ms-language")?.value;
  if (saved === "ko" || saved === "en") return saved;

  const accepted = (await headers()).get("accept-language") ?? "";
  const preferences = accepted.split(",").map(value => {
    const [tag, ...parameters] = value.trim().toLowerCase().split(";");
    const quality = parameters.find(parameter => parameter.trim().startsWith("q="));
    return { language: tag.split("-")[0], weight: quality ? Number(quality.trim().slice(2)) : 1 };
  });
  const preferred = preferences
    .filter(({ language, weight }) => (language === "ko" || language === "en") && weight > 0 && weight <= 1)
    .sort((a, b) => b.weight - a.weight)[0];
  return preferred?.language === "ko" ? "ko" : "en";
}
