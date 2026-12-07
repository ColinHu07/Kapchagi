import { getChatGPTUser } from "./chatgpt-auth";
import { KapchagiStudio } from "./kapchagi-studio";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await getChatGPTUser();

  return (
    <KapchagiStudio
      user={
        user
          ? { displayName: user.displayName, email: user.email }
          : null
      }
    />
  );
}

