(() => {
  const badge=document.getElementById("app-version");
  if(!badge) return;
  const build=window.LECOOOKBOOOK_VERSION||{};
  const version=typeof build.version==="string"&&/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(build.version)?build.version:"0.1.0-dev";
  const commit=typeof build.commit==="string"&&/^[a-f\d]{40}$/i.test(build.commit)?build.commit.toLowerCase():"";
  const label=`v${version}${commit?` · ${commit.slice(0,7)}`:""}`;
  const details=[`Version ${version}`,commit?`Commit ${commit}`:"Local development build"];
  if(build.builtAt&&Number.isFinite(Date.parse(build.builtAt))) details.push(`Built ${new Date(build.builtAt).toISOString()}`);
  if(build.runAttempt>1) details.push(`Deployment attempt ${build.runAttempt}`);
  badge.title=details.join("\n");
  badge.removeAttribute("aria-label");
  badge.replaceChildren();
  if(commit) {
    const link=document.createElement("a");
    link.href=`https://github.com/Justusvh/LeCoookBoook/commit/${commit}`;
    link.target="_blank";
    link.rel="noopener noreferrer";
    link.textContent=label;
    link.setAttribute("aria-label",`App version ${version}, commit ${commit.slice(0,7)}. Open commit details.`);
    badge.append(link);
  } else {
    badge.textContent=label;
    badge.setAttribute("aria-label",`App version ${version}, local development build`);
  }
})();
