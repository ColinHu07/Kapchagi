import { getChatGPTUser } from "./chatgpt-auth";
import { YearloomStudio } from "./yearloom-studio";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await getChatGPTUser();

  return (
    <YearloomStudio
      user={
        user
          ? { displayName: user.displayName, email: user.email }
          : null
      }
    />
  );
}

