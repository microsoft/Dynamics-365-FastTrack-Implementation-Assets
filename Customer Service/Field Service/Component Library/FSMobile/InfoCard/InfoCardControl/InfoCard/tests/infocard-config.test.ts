/** @jest-environment node */
import { execFileSync, execSync } from "child_process";
import { pacFetch } from "../../../tools/infocard-config";

jest.mock("child_process", () => ({
    execFileSync: jest.fn(),
    execSync: jest.fn(),
}));

describe("PAC FetchXML invocation", () => {
    it("passes quotes, backslashes and shell metacharacters as one literal argument", () => {
        const xml = `<fetch><entity name="systemform"><filter><condition value='C:\\forms\\" & $(echo unsafe) \`echo unsafe\` %PATH%'/></filter></entity></fetch>`;
        jest.mocked(execFileSync).mockReturnValue("<form />");

        expect(pacFetch(xml)).toBe("<form />");
        expect(execFileSync).toHaveBeenCalledWith(
            "pac",
            ["org", "fetch", "--xml", xml],
            { encoding: "utf-8", timeout: 30000 },
        );
        expect(execSync).not.toHaveBeenCalled();
    });

    it("propagates PAC failures", () => {
        jest.mocked(execFileSync).mockImplementation(() => { throw new Error("PAC failed"); });
        expect(() => pacFetch("<fetch />")).toThrow("PAC failed");
    });
});
