import test from "node:test";
import { keepsTheKeys } from "./helpers/window-keys.tsx";

const { AddSourceModal } = await import("@/components/add-source-modal");
const { AgeGateModal } = await import("@/components/age-gate-modal");
const { AnimeGenrePicker } = await import("@/components/anime-genre-picker");
const { EditFolderImagesModal } = await import("@/components/edit-folder-images-modal");

const none = () => {};

test("the age check keeps the keys until Back closes it", () =>
  keepsTheKeys((close) => <AgeGateModal open onClose={close} onPass={none} />, /./));

test("the window for an own source keeps the keys and starts on the link", () =>
  keepsTheKeys((close) => <AddSourceModal isOpen onClose={close} onSave={none} />, /^https/));

test("the pictures of a folder keep the keys and start on the first field", () =>
  keepsTheKeys(
    (close) => <EditFolderImagesModal isOpen onClose={close} onSave={none} />,
    /^https/,
  ));

test("the anime genres keep the keys and start on the first genre", () =>
  keepsTheKeys(
    (close) => <AnimeGenrePicker initial={[]} onSave={none} onClose={close} />,
    /^(?!Close)/,
  ));
