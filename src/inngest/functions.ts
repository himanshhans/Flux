import { inngest } from "./client";
import { createAgent, openai } from '@inngest/agent-kit';


export const helloWorld = inngest.createFunction(
  { id: "hello-world" },
  { event: "test/hello.world" },
  async ({ event, step }) => {
    await step.sleep("wait-a-moment", "5s");
    return { message: `Hello ${event.data.value}!` };
  },
);