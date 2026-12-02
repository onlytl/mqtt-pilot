import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Send } from "lucide-react";
import { isMyGo } from "mygo-runtime";
import { useActionState, useEffect, useState } from "react";
import { events, Greeter } from "./mygo";

export function App() {
  const hasRuntime = isMyGo();
  const [name, setName] = useState("");
  const [systemInfo, setSystemInfo] = useState("Loading system information…");
  const [clock, setClock] = useState("--:--:--");
  const [greeting, greet, isGreeting] = useActionState(
    async (_previous: string, values: FormData) => {
      try {
        return await Greeter.greet(String(values.get("name") ?? ""));
      } catch {
        return "Could not contact the Go service.";
      }
    },
    "",
  );

  useEffect(() => {
    if (!hasRuntime) return;

    // Dispose of both the IPC call and the event subscription on unmount.
    const request = new AbortController();
    void Greeter.info.with({ signal: request.signal })().then(
      ({ os, arch, goVersion }) => setSystemInfo(`${os}/${arch} · ${goVersion}`),
      () => {
        if (!request.signal.aborted) {
          setSystemInfo("System information unavailable.");
        }
      },
    );
    const unsubscribe = events.tick.on((time) => {
      setClock(new Date(time).toLocaleTimeString());
    });

    return () => {
      request.abort();
      unsubscribe();
    };
  }, [hasRuntime]);

  return (
    <main className="starter">
      <Heading level={1}>mqtt-pilot</Heading>
      <form action={greet} className="greeting-form">
        <TextInput
          label="Your name"
          isLabelHidden
          htmlName="name"
          placeholder="Your name"
          autoComplete="off"
          value={name}
          onChange={setName}
          hasAutoFocus={hasRuntime}
          isDisabled={!hasRuntime}
        />
        <Button
          label="Greet"
          icon={<Send size={16} aria-hidden="true" />}
          type="submit"
          variant="primary"
          isDisabled={!hasRuntime}
          isLoading={isGreeting}
        />
      </form>
      <div className="greeting" role="status">
        {greeting && <Text as="p">{greeting}</Text>}
      </div>
      <Text as="p" type="supporting">
        {hasRuntime ? `${systemInfo} · ${clock}` : "Open in MyGo to use the Go service."}
      </Text>
    </main>
  );
}
