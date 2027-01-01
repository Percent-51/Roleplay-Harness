import { onMessageReceived } from '@/function/update/on_message_received';
import { clearPiRequestControllers } from '@/function/update/pi/controller_registry';
import { handleVariablesInMessage } from '@/function/update_variables';
import { controlledStoppableEventOn } from '@/util';

/**
 * 注册消息接收和变量处理监听，并返回卸载函数。
 * 卸载时先取消 Pi 请求及提示词捕获，再移除监听，避免并发完成的捕获重新发起请求。
 */
export function initResponse() {
    const controller = new AbortController();
    type Completion = { generation: unknown; before: string; after: string; setup: Promise<void> };
    let completed = new WeakMap<object, Map<number | undefined, Completion>>();
    let writeTail: Promise<void> = Promise.resolve();
    const receive = (message_id: number) => {
        const row = SillyTavern.chat[message_id];
        const body = getChatMessages(message_id).at(-1)?.message;
        if (!row || !body || body.length < 5 || controller.signal.aborted) return;
        const swipe = row.swipe_id, generation = row.gen_started;
        const records = completed.get(row) ?? new Map<number | undefined, Completion>();
        completed.set(row, records);
        const previous = records.get(swipe);
        if (previous && previous.generation === generation && (previous.before === body || previous.after === body)) {
            return previous.setup;
        }
        const precedingWrite = writeTail;
        let release!: () => void;
        writeTail = new Promise<void>(resolve => { release = resolve; });
        let deferred: Promise<void> | undefined;
        const record: Completion = { generation, before: body, after: body, setup: Promise.resolve() };
        records.set(swipe, record);
        const commit = async (operation: () => Promise<void>) => {
            await precedingWrite;
            if (controller.signal.aborted) return;
            await operation();
            record.after = getChatMessages(message_id).at(-1)?.message ?? record.after;
        };
        const failed = () => { if (records.get(swipe) === record) records.delete(swipe); };
        record.setup = onMessageReceived(message_id, { signal: controller.signal, commit,
            deferredWrite: completion => { deferred = completion; } });
        record.setup.then(() => {
            if (deferred) deferred.then(release, () => { failed(); release(); });
            else release();
        }, () => { failed(); release(); });
        return record.setup;
    };
    const stop_list: Array<() => void> = [];
    stop_list.push(
        controlledStoppableEventOn(tavern_events.MESSAGE_SENT, handleVariablesInMessage)
    );
    stop_list.push(
        controlledStoppableEventOn(
            tavern_events.MESSAGE_RECEIVED,
            receive
        )
    );
    return () => {
        controller.abort();
        completed = new WeakMap();
        // Tombstone active capture attempts before tearing down response listeners. A capture
        // that settles concurrently must not be able to register a fresh Pi provider request.
        clearPiRequestControllers();
        stop_list.forEach(stop => stop());
    };
}
