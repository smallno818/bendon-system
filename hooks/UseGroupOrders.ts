import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { Store, Product, Order, SummaryItem, Group } from '@/types';

const CACHE_KEY_STORES = 'bendon_cache_stores_v1';
const CACHE_KEY_GROUPS = 'bendon_cache_groups_v1';

function readCache<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeCache(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 忽略無痕模式或空間不足錯誤
  }
}

export function useGroupOrders() {
  // --- 資料狀態 ---
  const [todayGroups, setTodayGroups] = useState<Group[]>([]);
  const [activeGroupId, setActiveGroupId] = useState<number | null>(null);
  const [storeList, setStoreList] = useState<Store[]>([]);
  
  const [menu, setMenu] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [summary, setSummary] = useState<SummaryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [historyLogs, setHistoryLogs] = useState<any[]>([]);
  const [isExpired, setIsExpired] = useState(false);

  // Ref 用來解決閉包舊值的問題
  const activeGroupIdRef = useRef<number | null>(null);

  useEffect(() => {
    activeGroupIdRef.current = activeGroupId;
  }, [activeGroupId]);

  // --- 內部輔助：計算統計 ---
  const calculateSummary = (ordersData: Order[]) => {
    const stats: Record<string, SummaryItem> = {};
    
    ordersData.forEach(order => {
      const qty = order.quantity || 1;
      // 確保單價精準度
      const unitPrice = Math.round(order.price * 10) / 10; 
      
      // ⭐️ 核心修改：組合「品項名稱_單價」作為唯一的群組 Key
      const key = `${order.item_name}_${unitPrice}`;

      // 如果這個「品項+價格」的組合還沒出現過，就先建立一個新的統計物件
      if (!stats[key]) {
        stats[key] = { 
          name: order.item_name, // 畫面顯示依然保持原本乾淨的餐點名稱
          count: 0, 
          total: 0, 
          orderDetails: [] 
        };
      }
      
      // 累加數量與金額，並推入訂單明細
      stats[key].count += qty;
      let newTotal = stats[key].total + (unitPrice * qty);
      stats[key].total = Math.round(newTotal * 10) / 10;
      stats[key].orderDetails.push({ 
        id: order.id, 
        customer_name: order.customer_name, 
        quantity: qty, 
        remark: order.remark 
      });
    });
    
    // 將 Object 轉換回陣列並寫入狀態
    setSummary(Object.values(stats));
  };

  // --- API 動作：抓取訂單 ---
  const fetchOrders = useCallback(async (groupId: number) => {
    // console.log('正在更新訂單，群組ID:', groupId);
    const { data } = await supabase
      .from('orders')
      .select('*')
      .eq('group_id', groupId)
      .order('created_at', { ascending: false });
    
    if (data) { 
      setOrders(data); 
      calculateSummary(data); 
    }
  }, []);

  // --- API 動作：切換群組 ---
  const switchGroup = useCallback(async (groupId: number, storeId: number) => {
    setActiveGroupId(groupId);
    
    const [{ data: menuData }] = await Promise.all([
      supabase
        .from('products')
        .select('*')
        .eq('store_id', storeId)
        .order('price', { ascending: true }),
      fetchOrders(groupId),
    ]);
    if (menuData) setMenu(menuData);
  }, [fetchOrders]);

  // --- API 動作：抓取所有未關閉的開團 (不限日期，直到手動關閉) ---
  const fetchTodayGroups = useCallback(async () => {
    const { data } = await supabase
      .from('daily_groups')
      .select('*, store:stores(*)')
      // ★ 修改：將原本的 end_time 排序，改為依據 created_at (建立時間) 由大到小排序
      // 這樣最新開的團就會在陣列的最前面 (也就是畫面的最左邊)，並且一進網頁就會優先顯示
      .order('created_at', { ascending: false });
    
    const nextGroups = (data as any) || [];
    setTodayGroups(nextGroups);
    writeCache(CACHE_KEY_GROUPS, nextGroups);
    setLoading(false);
  }, []);

  // --- ★ 修改：改為精準依「結單日期」抓取歷史紀錄 ---
  const fetchHistoryByDate = useCallback(async (dateStr: string) => {
    // 建立當天臺灣時間的 00:00:00 與 23:59:59 範圍，轉為 ISO 格式給資料庫比對
    const startOfDay = new Date(`${dateStr}T00:00:00+08:00`).toISOString();
    const endOfDay = new Date(`${dateStr}T23:59:59+08:00`).toISOString();

    const { data, error } = await supabase
      .from('group_history_logs')
      .select('*')
      .gte('end_time', startOfDay) // ★ 大於等於當天 00:00
      .lte('end_time', endOfDay)   // ★ 小於等於當天 23:59
      .order('created_at', { ascending: false });
    
    if (data) setHistoryLogs(data);
    if (error) console.error('獲取歷史紀錄失敗:', error);
  }, []);

  // --- 監聽資料變化並自動導航 (Auto-Switch Logic) ---
  useEffect(() => {
    if (loading) return;

    // 1. 如果完全沒團 -> 清空狀態
    if (todayGroups.length === 0) {
      setActiveGroupId(null);
      setOrders([]);
      setSummary([]);
      return;
    }

    const currentId = activeGroupIdRef.current;
    const currentGroupStillExists = todayGroups.find(g => g.id === currentId);

    // 2. 如果目前選中的團不見了 (被刪除) -> 自動跳轉到第一團
    if (!currentId || !currentGroupStillExists) {
      const firstGroup = todayGroups[0];
      switchGroup(firstGroup.id, firstGroup.store_id);
    } 
    // 3. 如果團還在，但資料可能舊了 -> 順手刷新訂單
    else if (currentId) {
      // 這裡不強制 fetchOrders，避免過度刷新，由 Real-time 負責即可
    }
  }, [todayGroups, loading, switchGroup]);


  // --- API 動作：抓取店家列表 ---
  const fetchStores = useCallback(async () => {
    const twentyOneDaysAgo = new Date();
    twentyOneDaysAgo.setDate(twentyOneDaysAgo.getDate() - 21);

    // 1 & 2. 並行抓取所有店家與近 21 天的開團快照紀錄
    const [{ data: storesData }, { data: recentHistory }] = await Promise.all([
      supabase.from('stores').select('*').order('id'),
      supabase
        .from('group_history_logs')
        .select('store_id')
        .gte('created_at', twentyOneDaysAgo.toISOString()),
    ]);

    // 3. 計算各店家開團次數
    const counts: Record<number, number> = {};
    if (recentHistory) {
      recentHistory.forEach(h => {
        const sid = Number(h.store_id);
        counts[sid] = (counts[sid] || 0) + 1;
      });
    }

    if (storesData) {
      // 4. 強制合併邏輯
      const enrichedStores = storesData.map(store => {
        const storeId = Number(store.id);
        const count = counts[storeId] || 0;
        
        return Object.assign({}, store, {
          recentCount: count
        });
      });
      
      setStoreList(enrichedStores);
      writeCache(CACHE_KEY_STORES, enrichedStores);
    }
  }, []);

  // --- 結單狀態檢查邏輯（僅在狀態實際改變時觸發 re-render） ---
  useEffect(() => {
    const checkExpired = () => {
      if (!activeGroupId || todayGroups.length === 0) return;
      const currentGroup = todayGroups.find(g => g.id === activeGroupId);
      if (!currentGroup?.end_time) return;

      const expired = new Date(currentGroup.end_time).getTime() <= Date.now();
      setIsExpired(prev => (prev === expired ? prev : expired));
    };

    checkExpired();
    const timer = setInterval(checkExpired, 1000);
    return () => clearInterval(timer);
  }, [activeGroupId, todayGroups]);

  // --- ★★★ 核心：Real-time 跨裝置監聽 ★★★ ---
  useEffect(() => {
    // 先從本地快取秒讀上次的店家列表與開團狀態，再於背景同步最新資料
    const cachedStores = readCache<Store[]>(CACHE_KEY_STORES);
    if (cachedStores) setStoreList(cachedStores);

    const cachedGroups = readCache<Group[]>(CACHE_KEY_GROUPS);
    if (cachedGroups !== null) {
      setTodayGroups(cachedGroups);
      setLoading(false);
    }

    fetchStores();
    fetchTodayGroups();
    
    const channel = supabase.channel('global_changes')
      
      // (A) 監聽群組變化
      .on('postgres_changes' as any, { event: '*', schema: 'public', table: 'daily_groups' }, (payload: any) => {
        // ★ 關鍵修正：如果是 DELETE 事件，直接在本地狀態把該群組移除，不要等 fetch
        // 這就是 Optimistic Update (樂觀更新)，讓 UI 瞬間反應
        if (payload.eventType === 'DELETE' && payload.old.id) {
          console.log('收到刪除群組訊號，立即移除 ID:', payload.old.id);
          setTodayGroups((prev) => prev.filter(g => g.id !== payload.old.id));
        } else {
          // 如果是 INSERT 或 UPDATE，還是乖乖重抓比較保險
          fetchTodayGroups();
        }
      })
      
      // (B) 監聽訂單變化
      .on('postgres_changes' as any, { event: '*', schema: 'public', table: 'orders' }, () => {
        // 當訂單變動時，重抓目前顯示群組的訂單
        if (activeGroupIdRef.current) {
          fetchOrders(activeGroupIdRef.current);
        }
      })
      .subscribe();
    
    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchStores, fetchTodayGroups, fetchOrders]);

  // --- 使用者動作 ---

  const createOrder = async (itemName: string, itemPrice: number, quantity: number, customerName: string, remark: string = '') => {
    // 第一道防線：本地端初步阻擋 (為了 UI 反應快速)
    if (isExpired) throw new Error('已經超過結單時間');
    if (!activeGroupId) throw new Error('沒有選擇群組');

    const currentGroup = todayGroups.find(g => g.id === activeGroupId);
    if (!currentGroup) throw new Error('找不到該群組資料');

    // ★ 第二道防線：向伺服器請求標準時間 (防止竄改本地時間)
    try {
      const timeRes = await fetch('/api/server-time');
      const { now: serverTime } = await timeRes.json();
      
      const serverNow = new Date(serverTime).getTime();
      const groupEnd = new Date(currentGroup.end_time).getTime();

      // 用伺服器的時間來做最終裁決
      if (serverNow > groupEnd) {
        throw new Error('伺服器判定：已超過結單時間，無法下單！');
      }
    } catch (err: any) {
      // 如果是我們自己丟出的錯誤，就原封不動往外丟
      if (err.message.includes('伺服器判定')) throw err;
      // 如果只是網路不穩抓不到時間，就不強制阻擋，或者您也可以選擇嚴格阻擋
      console.warn('無法取得伺服器時間，跳過二次驗證', err);
    }

    // 通過重重考驗，才允許寫入資料庫
    const { error } = await supabase.from('orders').insert([{ 
      item_name: itemName, 
      price: itemPrice, 
      customer_name: customerName,
      quantity: quantity,
      group_id: activeGroupId,
      remark: remark || null
    }]);

    if (error) throw error;
    await fetchOrders(activeGroupId);
  };

  const deleteOrder = async (orderId: number) => {
    if (isExpired) throw new Error('已結單，無法刪除');
    if (!activeGroupId) return;

    const { error } = await supabase.from('orders').delete().eq('id', orderId);
    if (error) throw error;
    await fetchOrders(activeGroupId);
  };

  const createGroup = async (storeId: number, endTime: string, groupName: string) => {
    // ★ 新增：檢查開團數量限制 (最後一道防線)
    if (todayGroups.length >= 5) {
      throw new Error('同時最多只能開啟 5 個團購！請先關閉其他團購。');
    }
    
    const todayStr = new Date().toISOString().split('T')[0];
    const fullEndDateTime = new Date(endTime).toISOString();

    const { error } = await supabase.from('daily_groups').insert([{
      order_date: todayStr,
      store_id: storeId,
      end_time: fullEndDateTime,
      name: groupName || null
    }]);

    if (error) throw error;
    await fetchTodayGroups(); 
  };

  const closeGroup = async () => {
    if (!activeGroupId) return;

    const currentGroup = todayGroups.find(g => g.id === activeGroupId);
    
    if (currentGroup) {
      const now = new Date().getTime();
      const end = new Date(currentGroup.end_time).getTime();
      const isGroupExpired = now >= end;

      const { count } = await supabase
        .from('orders')
        .select('*', { count: 'exact', head: true })
        .eq('group_id', activeGroupId);

      const hasOrders = (count || 0) > 0;

      if (isGroupExpired && hasOrders) {
          const totalCount = summary.reduce((a, b) => a + b.count, 0);
          const totalAmount = summary.reduce((a, b) => a + b.total, 0);

          // 將訂單明細打包成 JSON 寫入 group_history_logs
          const { error: snapError } = await supabase.from('group_history_logs').insert([{
            original_group_id: activeGroupId, // ★ 1. 塞入原本的群組 ID，作為唯一防護鎖
            store_id: currentGroup.store_id, 
            store_name: currentGroup.store.name,
            order_date: currentGroup.order_date,
            end_time: currentGroup.end_time,
            total_count: totalCount,
            total_amount: Math.round(totalAmount * 10) / 10,
            summary_json: summary 
          }]);

          // ★ 2. 捕捉錯誤
          if (snapError) {
            // '23505' 是 PostgreSQL 的 Unique Violation (違反唯一值) 錯誤代碼
            if (snapError.code === '23505') {
              console.log('此團已被處理過，跳過重複備份');
              alert('動作太慢啦！此團購剛好已經被關閉並備份囉！');
              // 把這團從畫面上清掉
              setTodayGroups((prev) => prev.filter(g => g.id !== activeGroupId));
              return; // ★ 提早結束，絕對不要往下執行刪除動作
            } else {
              console.error('寫入快照失敗:', snapError);
              alert('備份失敗，請稍後再試或查看開發者工具');
              return; 
            }
          }
        }
    }
    
    // 清空舊資料，保持系統乾淨
    await supabase.from('orders').delete().eq('group_id', activeGroupId);
    const { error } = await supabase.from('daily_groups').delete().eq('id', activeGroupId);
    
    if (error) throw error;
    
    setTodayGroups((prev) => prev.filter(g => g.id !== activeGroupId));
  };
  // --- ★ 新增：提早結單 (將結單時間改為現在) ---
  const closeGroupEarly = async () => {
    if (!activeGroupId) return;
    
    // 取得當下的 ISO 時間字串
    const now = new Date().toISOString();
    
    // 去資料庫更新這個群組的 end_time
    const { error } = await supabase
      .from('daily_groups')
      .update({ end_time: now })
      .eq('id', activeGroupId);

    if (error) throw error;
    
    // 更新完後重新抓取群組資料，讓畫面瞬間變成「已結單」
    await fetchTodayGroups(); 
  };
  // --- ★ 新增：將列印狀態寫入資料庫 ---
  const markGroupAsPrinted = async (groupId: number) => {
    const { error } = await supabase
      .from('daily_groups')
      .update({ is_printed: true })
      .eq('id', groupId);
      
    if (!error) {
      fetchTodayGroups(); // 更新成功後，重新撈取資料讓畫面同步
    } else {
      console.error('更新列印狀態失敗:', error);
    }
  };
  return {
    todayGroups,
    activeGroupId,
    historyLogs,          // ★ 新增這行
    fetchHistoryByDate,   // ★ 新增這行
    activeGroup: todayGroups.find(g => g.id === activeGroupId),
    storeList,
    menu,
    orders,
    summary,
    loading,
    isExpired,
    switchGroup,
    createOrder,
    deleteOrder,
    createGroup,
    closeGroup,
    closeGroupEarly, // ★ 記得把它 return 出去
    markGroupAsPrinted,
  };
}