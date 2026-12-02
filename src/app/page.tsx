import Portfolio from "@/components/Portfolio";
import { requestLanguage } from "@/lib/locale";

export default async function Home() {
  return <Portfolio admin={false} initialLanguage={await requestLanguage()} />;
}
