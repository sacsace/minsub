import Portfolio from "@/components/Portfolio";
import { requestLanguage } from "@/lib/locale";

export default async function Admin() {
  return <Portfolio admin initialLanguage={await requestLanguage()} />;
}
