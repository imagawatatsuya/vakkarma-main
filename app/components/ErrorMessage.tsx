import ErrorRedirect from "../islands/ErrorRedirect"; // Import the island

// eslint-disable-next-line @typescript-eslint/naming-convention
export const ErrorMessage = ({ error }: { error: Error }) => {
  return (
    <div className="flex flex-col items-center justify-center min-h-screen">
      <p className="text-red-500 text-lg font-bold">エラーが発生しました</p>
      <p className="text-gray-700">{error.name === "DatabaseError" ? "処理を完了できませんでした。時間をおいてお試しください。" : error.message}</p>
      <a
        href="/"
        className="text-blue-500 hover:underline mt-4"
      >
        戻る
      </a>
      {/* Add the ErrorRedirect island */}
      <ErrorRedirect />
    </div>
  );
};
