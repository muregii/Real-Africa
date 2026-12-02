import { useLayoutEffect } from "react";
import { useLocation } from "react-router-dom";

const ScrollToTop = () => {
  const location = useLocation();

  useLayoutEffect(() => {
    // Reset on every navigation, including a new entry for the same path.
    window.scrollTo(0, 0);
  }, [location.key]);

  return null;
};

export default ScrollToTop;
