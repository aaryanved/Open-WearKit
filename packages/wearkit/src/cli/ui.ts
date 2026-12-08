import * as clack from "@clack/prompts";

/** Thrown when the user cancels an interactive prompt. */
export class CancelledError extends Error {}

export interface ChoiceOption<T extends string> {
  value: T;
  label: string;
  hint?: string;
}

/**
 * Terminal output. Interactive sessions get clack's prompts and formatting. Everything else (CI,
 * AI coding agents, pipes, `--yes`) gets plain, line-oriented output and never waits for input,
 * so the CLI can run unattended.
 */
export interface Ui {
  readonly interactive: boolean;
  intro(title: string): void;
  outro(message: string): void;
  step(message: string): void;
  info(message: string): void;
  success(message: string): void;
  warn(message: string): void;
  error(message: string): void;
  note(title: string, body: string): void;
  confirm(message: string, initial: boolean): Promise<boolean>;
  multiselect<T extends string>(
    message: string,
    options: Array<ChoiceOption<T>>,
    initial: T[],
  ): Promise<T[]>;
}

export function createUi(options: { interactive: boolean; quiet?: boolean }): Ui {
  return options.interactive ? interactiveUi() : plainUi(options.quiet ?? false);
}

function unwrap<T>(value: T | symbol): T {
  if (clack.isCancel(value)) {
    clack.cancel("Cancelled. Nothing else was changed.");
    throw new CancelledError();
  }
  return value as T;
}

function interactiveUi(): Ui {
  return {
    interactive: true,
    intro(title) {
      clack.intro(title);
    },
    outro(message) {
      clack.outro(message);
    },
    step(message) {
      clack.log.step(message);
    },
    info(message) {
      clack.log.info(message);
    },
    success(message) {
      clack.log.success(message);
    },
    warn(message) {
      clack.log.warn(message);
    },
    error(message) {
      clack.log.error(message);
    },
    note(title, body) {
      clack.note(body, title);
    },
    async confirm(message, initial) {
      return unwrap<boolean>(await clack.confirm({ message, initialValue: initial }));
    },
    async multiselect<T extends string>(
      message: string,
      options: Array<ChoiceOption<T>>,
      initial: T[],
    ) {
      const choices = options.map((option) =>
        option.hint === undefined
          ? { value: option.value, label: option.label }
          : { value: option.value, label: option.label, hint: option.hint },
      );
      const result = await clack.multiselect<string>({
        message,
        options: choices,
        initialValues: initial,
        required: true,
      });
      // Every selected value comes from `options`, so it is a T.
      return unwrap<string[]>(result) as T[];
    },
  };
}

function plainUi(quiet: boolean): Ui {
  const print = (line: string) => {
    if (!quiet) process.stdout.write(`${line}\n`);
  };
  return {
    interactive: false,
    intro(title) {
      print(title);
    },
    outro(message) {
      print(message);
    },
    step(message) {
      print(`- ${message}`);
    },
    info(message) {
      print(`  ${message}`);
    },
    success(message) {
      print(`✓ ${message}`);
    },
    warn(message) {
      print(`! ${message}`);
    },
    error(message) {
      process.stderr.write(`✗ ${message}\n`);
    },
    note(title, body) {
      print(`\n${title}\n${body.replace(/^/gm, "  ")}\n`);
    },
    confirm(_message, initial) {
      return Promise.resolve(initial);
    },
    multiselect(_message, _options, initial) {
      return Promise.resolve(initial);
    },
  };
}
