export interface StaticEnglishWord {
  globalItemId: string;
  word: string;
  partOfSpeech: string;
  phonetic: string;
  meaningZh: string;
  example: string;
  category: string;
  tags: string[];
}

export interface StaticCloudTopic {
  globalItemId: string;
  title: string;
  provider: string;
  category: string;
  summary: string;
  tags: string[];
}

// Static vocabulary catalog lives on the frontend site (zero redundant static DB storage!)
export const ENGLISH_CATALOG: StaticEnglishWord[] = [
  {
    globalItemId: "en:word:volcano:noun:volcano",
    word: "volcano",
    partOfSpeech: "n.",
    phonetic: "/vɒlˈkeɪnəʊ/",
    meaningZh: "火山",
    example: "Mount Fuji is an iconic dormant volcano in Japan.",
    category: "nature",
    tags: ["toeic", "cet4", "noun"],
  },
  {
    globalItemId: "en:word:prevail:verb:be-prevalent",
    word: "prevail (义项1: 盛行)",
    partOfSpeech: "v.",
    phonetic: "/prɪˈveɪl/",
    meaningZh: "流行，盛行，普遍存在",
    example: "Calm weather is expected to prevail throughout the week.",
    category: "business",
    tags: ["toeic", "polysemy", "verb"],
  },
  {
    globalItemId: "en:word:prevail:verb:win",
    word: "prevail (义项2: 获胜)",
    partOfSpeech: "v.",
    phonetic: "/prɪˈveɪl/",
    meaningZh: "战胜，占优势",
    example: "Justice and sound engineering will ultimately prevail.",
    category: "business",
    tags: ["toeic", "polysemy", "verb"],
  },
  {
    globalItemId: "en:word:cognitive:adj:cognitive",
    word: "cognitive",
    partOfSpeech: "adj.",
    phonetic: "/ˈkɒɡnətɪv/",
    meaningZh: "认知的，认识能力的",
    example: "Spaced repetition significantly improves cognitive retention.",
    category: "academic",
    tags: ["ai", "academic", "adj"],
  },
  {
    globalItemId: "en:word:fraudster:noun:fraudster",
    word: "fraudster",
    partOfSpeech: "n.",
    phonetic: "/ˈfrɔːdstə(r)/",
    meaningZh: "诈骗犯，欺诈者",
    example: "Two-stage email verification blocks fraudsters from taking over accounts.",
    category: "security",
    tags: ["security", "toeic", "noun"],
  },
];

// Static cloud knowledge catalog
export const CLOUD_CATALOG: StaticCloudTopic[] = [
  {
    globalItemId: "cloud:aws:network:vpc",
    title: "AWS VPC",
    provider: "AWS",
    category: "aws-network",
    summary: "虚拟私有云：自定义 CIDR、公有/私有子网、路由表、IGW、NAT Gateway 与安全组。",
    tags: ["aws", "network", "vpc"],
  },
  {
    globalItemId: "cloud:aws:network:direct-connect",
    title: "AWS Direct Connect",
    provider: "AWS",
    category: "aws-network",
    summary: "本地数据中心到 AWS 的专用物理网络连接，提供低延迟与稳定带宽。",
    tags: ["aws", "network", "hybrid"],
  },
  {
    globalItemId: "cloud:aws:compute:lambda",
    title: "AWS Lambda",
    provider: "AWS",
    category: "aws-serverless",
    summary: "事件驱动无服务器计算服务，按实际执行时间与请求次数计费。",
    tags: ["aws", "serverless"],
  },
  {
    globalItemId: "cloud:oci:network:fastconnect",
    title: "OCI FastConnect",
    provider: "OCI",
    category: "oci-network",
    summary: "Oracle Cloud 专用高速私有连接，避免公网波动并降低出站流量费用。",
    tags: ["oci", "network"],
  },
  {
    globalItemId: "cloud:k8s:workload:deployment",
    title: "Kubernetes Deployment",
    provider: "Kubernetes",
    category: "k8s",
    summary: "声明式无状态工作负载控制器，支持滚动更新、回滚与副本自愈。",
    tags: ["k8s", "workload"],
  },
  {
    globalItemId: "cloud:k8s:network:service",
    title: "Kubernetes Service",
    provider: "Kubernetes",
    category: "k8s",
    summary: "为动态变化的 Pod 集合提供稳定虚拟 IP 与服务发现（ClusterIP / NodePort / LoadBalancer）。",
    tags: ["k8s", "network"],
  },
  {
    globalItemId: "cloud:terraform:state:remote-state",
    title: "Terraform State",
    provider: "Terraform",
    category: "iac",
    summary: "基础设施状态映射文件，支持远程后端锁机制以防止并发修改冲突。",
    tags: ["terraform", "iac"],
  },
  {
    globalItemId: "cloud:aws:network:api-gateway",
    title: "API Gateway",
    provider: "AWS / Cloud",
    category: "serverless",
    summary: "统一 API 入口网关，提供路由、限流、认证鉴权、CORS 与监控能力。",
    tags: ["api", "serverless", "security"],
  },
];
